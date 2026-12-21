'use strict';
// R6.3 central administration API (candidate). Same-origin only (paths under /api/admin/, no CORS). Every route checks a permission
// on the server through staff.authorize(); the browser never decides a role. Money moves and exchange rates stay with the owner
// (server/ledger/handler.js, server/wallet/handler.js keep using the owner session only).
const { AppError } = require('../errors');
const P = require('./permissions');
const { status: migrationStatus } = require('../db/migrate');
const path = require('path');

const ROUTES = new Set(['/api/admin/me', '/api/admin/session/logout', '/api/admin/session/password', '/api/admin/staff', '/api/admin/staff/create', '/api/admin/staff/update',
  '/api/admin/staff/reset-credentials', '/api/admin/staff/revoke-sessions', '/api/admin/customers', '/api/admin/customers/status', '/api/admin/bookings',
  '/api/admin/reports/summary', '/api/admin/system', '/api/admin/audit', '/api/admin/notifications', '/api/admin/providers', '/api/admin/permissions',
  '/api/admin/bookings/detail', '/api/admin/bookings/resolve',
  '/api/admin/settings/commission', '/api/admin/settings/commission/history',
  '/api/admin/hotels', '/api/admin/hotels/save', '/api/admin/hotels/room', '/api/admin/hotels/requests', '/api/admin/hotels/requests/status']);

function createStaffHandler({ staff, accounts, adminAuth, env = process.env, providers = () => ({}), operator = () => null, hotels = () => null, settings = null }) {
  const db = () => { if (accounts.state.status !== 'ready') throw new AppError(503, 'DATABASE_UNAVAILABLE', 'Database unavailable.'); return accounts.db; };
  const need = (req, m) => { if (req.method !== m) throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Use ' + m + '.'); };
  const obj = b => { if (!b || typeof b !== 'object' || Array.isArray(b)) throw new AppError(400, 'INVALID_JSON', 'Expected a JSON object.'); return b; };
  const limitOf = (u, d = 50) => Math.min(200, Math.max(1, Number(u.searchParams.get('limit')) || d));

  async function handle(req, res, ctx) {
    const u = new URL(req.url, 'http://local'), p = u.pathname;
    if (!ROUTES.has(p)) return false;
    if (req.method !== 'GET') adminAuth.csrf(req);   // custom header + same-origin check on every state change
    const send = (b, code = 200) => { ctx.json(res, code, b); return true; };
    const body = async () => obj(await ctx.readJson(req));
    const audit = { ip: ctx.ip };

    if (p === '/api/admin/me') { need(req, 'GET'); const w = await staff.principal(req); return send({ user: w.user, displayName: w.displayName || w.user, role: w.role, permissions: w.permissions, kind: w.kind }); }
    if (p === '/api/admin/permissions') { need(req, 'GET'); await staff.authorize(req, 'staff.manage'); return send({ roles: P.ROLES, ceiling: P.CEILING, defaults: P.DEFAULTS, ownerOnly: P.OWNER_ONLY }); }
    if (p === '/api/admin/session/logout') {
      need(req, 'POST'); let w = null; try { w = await staff.principal(req); } catch (_) { /* already logged out */ }
      await staff.logout(req, w); res.setHeader('Set-Cookie', [adminAuth.clearCookie(req), staff.clearStaffCookie(req)]); return send({ ok: true });
    }
    if (p === '/api/admin/session/password') { need(req, 'POST'); const w = await staff.principal(req); return send(await staff.changeOwnPassword(w, await body(), audit)); }

    // ---- staff management: owner only (staff.manage is not grantable) ----
    if (p === '/api/admin/staff') { need(req, 'GET'); await staff.authorize(req, 'staff.manage'); return send({ staff: await staff.listStaff() }); }
    if (p === '/api/admin/staff/create') { need(req, 'POST'); const w = await staff.authorize(req, 'staff.manage'); return send(await staff.createStaff(w, await body(), audit)); }
    if (p === '/api/admin/staff/update') { need(req, 'POST'); const w = await staff.authorize(req, 'staff.manage'); return send(await staff.updateStaff(w, await body(), audit)); }
    if (p === '/api/admin/staff/reset-credentials') { need(req, 'POST'); const w = await staff.authorize(req, 'staff.manage'); return send(await staff.resetStaffCredentials(w, await body(), audit)); }
    if (p === '/api/admin/staff/revoke-sessions') {
      need(req, 'POST'); const b = await body(); const w = await staff.authorize(req, b.owner === true ? 'sessions.revoke_owner' : 'staff.manage');
      const out = await staff.revokeSessions(w, b, audit); if (b.owner === true) res.setHeader('Set-Cookie', adminAuth.clearCookie(req)); return send(out);
    }

    // ---- customers (re-uses the existing customer service: same validation, audit and session revocation) ----
    if (p === '/api/admin/customers') { need(req, 'GET'); await staff.authorize(req, 'customers.read'); return send(await accounts.service.adminList(u.searchParams.get('q'), u.searchParams.get('limit'))); }
    if (p === '/api/admin/customers/status') { need(req, 'POST'); const w = await staff.authorize(req, 'customers.manage'); return send(await accounts.service.adminSetStatus({ ip: ctx.ip, ua: req.headers['user-agent'] }, w.actorId, await body())); }

    // ---- read models straight from PostgreSQL ----
    const d = db(), has = async t => (await d.query('SELECT to_regclass($1) IS NOT NULL AS ok', [d.schema + '.' + t])).rows[0].ok;
    if (p === '/api/admin/bookings') {
      need(req, 'GET'); await staff.authorize(req, 'bookings.read');
      if (!(await has('flight_bookings'))) return send({ available: false, bookings: [] });
      const st = u.searchParams.get('status'), args = [limitOf(u)], where = st && /^[a-z_]{3,30}$/.test(st) ? (args.push(st), 'WHERE b.status = $2') : '';
      const rows = (await d.query(`SELECT b.booking_no, b.status, b.mode, b.provider, b.total_toman::text, b.created_at, b.updated_at, c.customer_no FROM flight_bookings b
        JOIN customers c ON c.id = b.customer_id ${where} ORDER BY b.created_at DESC LIMIT $1`, args)).rows;
      return send({ available: true, sandbox: true, bookings: rows });   // no passenger names or documents here
    }
    if (p === '/api/admin/bookings/detail') { need(req, 'GET'); await staff.authorize(req, 'bookings.read'); if (!(await has('flight_bookings'))) throw new AppError(404, 'NOT_FOUND', 'Booking tables are not installed.'); return send(await operator().detail(u.searchParams.get('no'))); }
    if (p === '/api/admin/bookings/resolve') {
      // D5: resolving to 'reserved' moves no money (bookings.manage); 'ticketed' captures and 'failed' releases money -> owner only (wallets.manage)
      need(req, 'POST'); const b = await body(); const op = operator(); const w = await staff.authorize(req, op.MONEY.has(b.outcome) ? 'wallets.manage' : 'bookings.manage');
      return send(await op.resolve(w, b, { ipHash: staff.ipHash(ctx.ip) }));
    }
    if (p.startsWith('/api/admin/hotels')) {
      const w = await staff.authorize(req, 'hotels.manage'), hs = hotels(); if (!hs || !(await has('hotels'))) throw new AppError(503, 'HOTELS_NOT_MIGRATED', 'Run the operations migrations (0009) first.');
      if (p === '/api/admin/hotels') { need(req, 'GET'); return send(await hs.adminList()); }
      if (p === '/api/admin/hotels/requests') { need(req, 'GET'); return send({ requests: await hs.adminRequests({ status: u.searchParams.get('status') }) }); }
      need(req, 'POST'); const b = await body(), c = { ipHash: staff.ipHash(ctx.ip) };
      if (p === '/api/admin/hotels/save') return send(await hs.upsertHotel(w, b, c));
      if (p === '/api/admin/hotels/room') return send(await hs.upsertRoom(w, b, c));
      return send(await hs.setStatus(w, b, c));
    }
    if (p === '/api/admin/settings/commission') {   // R6.8: read = reports.read; change = owner only (commissions.manage), audited
      if (!settings) throw new AppError(503, 'SETTINGS_UNAVAILABLE', 'Settings are not available.');
      if (req.method === 'GET') { await staff.authorize(req, 'reports.read'); return send({ policy: await settings.feePolicy(true) }); }
      need(req, 'POST'); const w = await staff.authorize(req, 'commissions.manage');
      return send({ policy: await settings.setFeePolicy(w.actorId || w.user || 'owner', obj(await ctx.readJson(req)), { ipHash: staff.ipHash(ctx.ip) }) });
    }
    if (p === '/api/admin/settings/commission/history') { need(req, 'GET'); await staff.authorize(req, 'reports.read'); if (!settings) throw new AppError(503, 'SETTINGS_UNAVAILABLE', 'Settings are not available.'); return send({ history: await settings.history(limitOf(u, 30)) }); }
    if (p === '/api/admin/reports/summary') {
      need(req, 'GET'); const w = await staff.authorize(req, 'reports.read');
      const out = { generatedAt: new Date().toISOString(), customers: (await d.query('SELECT status, count(*)::int AS n FROM customers GROUP BY status ORDER BY status')).rows };
      out.bookings = (await has('flight_bookings')) ? (await d.query('SELECT status, count(*)::int AS n, coalesce(sum(total_toman),0)::text AS total_toman FROM flight_bookings GROUP BY status ORDER BY status')).rows : [];
      // R6.7 commissions: our platform fee (markup) + the agency commission the supplier reports (Snapp Trip totalCommission), issued bookings only.
      if (await has('flight_bookings')) out.commissions = (await d.query("SELECT provider, count(*)::int AS bookings, coalesce(sum(fare_toman),0)::text AS fare_toman, coalesce(sum(platform_fee_toman),0)::text AS platform_fee_toman, coalesce(sum(CASE WHEN price_snapshot->'supplier'->>'commissionToman' ~ '^[0-9]{1,15}$' THEN (price_snapshot->'supplier'->>'commissionToman')::bigint ELSE 0 END),0)::text AS supplier_commission_toman FROM flight_bookings WHERE status IN ('ticketed','partially_cancelled','completed') GROUP BY provider ORDER BY provider")).rows;
      if (await has('vpn_orders')) out.vpnOrders = (await d.query('SELECT status, count(*)::int AS n, coalesce(sum(price_toman),0)::text AS total_toman FROM vpn_orders GROUP BY status ORDER BY status')).rows;
      if (await has('hotel_requests')) out.hotelRequests = (await d.query('SELECT status, count(*)::int AS n FROM hotel_requests GROUP BY status ORDER BY status')).rows;
      out.last7Days = (await d.query("SELECT to_char(day, 'YYYY-MM-DD') AS day, (SELECT count(*)::int FROM customers WHERE created_at >= day AND created_at < day + interval '1 day') AS new_customers FROM generate_series(date_trunc('day', now()) - interval '6 days', date_trunc('day', now()), interval '1 day') AS day")).rows;
      if (w.permissions.includes('wallets.read') && (await has('wallets'))) out.wallets = (await d.query("SELECT count(*)::int AS wallets, coalesce(sum(available_balance),0)::text AS available_toman, coalesce(sum(reserved_balance),0)::text AS reserved_toman, coalesce(sum(pending_balance),0)::text AS pending_toman FROM wallets")).rows[0];
      return send(out);
    }
    if (p === '/api/admin/audit') {
      need(req, 'GET'); await staff.authorize(req, 'audit.read');
      return send({ audit: (await d.query('SELECT id::text, at, actor_type, actor_id, action, entity_type, entity_id FROM audit_logs ORDER BY id DESC LIMIT $1', [limitOf(u, 100)])).rows });
    }
    if (p === '/api/admin/notifications') {   // counts only: never recipients or verification/reset links
      need(req, 'GET'); await staff.authorize(req, 'notifications.read');
      return send({ mailMode: 'sandbox', outbox: (await d.query("SELECT template, count(*)::int AS n, max(at) AS last FROM mail_outbox GROUP BY template ORDER BY template")).rows });
    }
    if (p === '/api/admin/system') {
      need(req, 'GET'); await staff.authorize(req, 'system.read'); const root = path.join(__dirname, '..', 'db');
      const tracks = {}; for (const [k, dir] of [['core', undefined], ['bookings', path.join(root, 'migrations-3c')], ['ops', path.join(root, 'migrations-ops')]]) { const s = await migrationStatus(d, d.schema, dir); tracks[k] = { pending: s.pending, changed: s.changed }; }
      return send({ database: accounts.state.status, schema: d.schema, migrations: tracks, staffAccess: staff.state.ready, ownerMfa: staff.ownerMfa,
        flags: { bookingsEnabled: env.BOOKINGS_ENABLED === 'true', liveTransactions: env.ALLOW_LIVE_TRANSACTIONS === 'true', adminMoneyOps: env.WALLET_ADMIN_MONEY_OPS === 'true', walletEnv: env.WALLET_ENV || 'sandbox', vpnSales: false },
        uptimeSec: Math.round(process.uptime()), node: process.version });
    }
    if (p === '/api/admin/providers') { need(req, 'GET'); await staff.authorize(req, 'providers.read'); return send(providers()); }
    return false;
  }
  return { handle, owns: p => ROUTES.has(p) };
}
module.exports = { createStaffHandler, ROUTES };
