'use strict';
// Central sandbox operations dashboard. No provider secrets, passenger PII, real bookings or money.
const { AppError } = require('../errors');
const { writeAudit } = require('../customers/audit');
const DURATIONS = [1, 3, 6, 12];
const routes = new Set(['/api/admin/operations','/api/admin/vpn/packages','/api/vpn/packages']);
const empty = () => DURATIONS.map(months => ({ months, iqd: null, toman: null, available: false }));
const validPrice = n => n === null || (Number.isSafeInteger(n) && n > 0 && n <= 1000000000);
function validatePackage(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b) || !DURATIONS.includes(b.months) ||
      !validPrice(b.iqd) || !validPrice(b.toman) || (b.iqd === null) !== (b.toman === null) ||
      Object.keys(b).some(k => !['months','iqd','toman'].includes(k))) {
    throw new AppError(400, 'VALIDATION', 'Use an allowed duration and two positive whole-currency prices, or clear both.');
  }
  return { months: b.months, iqd: b.iqd, toman: b.toman };
}
function createOpsHandler({ accounts, adminAuth, liveReady = false, c724, sandbox, env = {}, authorize = null }) {
  // R6.3: with staff access, every route checks a permission on the server (operations: reports.read, VPN catalogue: vpn.manage).
  const allow = async (req, perm) => authorize ? authorize(req, perm) : adminAuth.session(req);
  const db = () => accounts.state.status === 'ready' ? accounts.db : null;
  const needDb = () => { const d = db(); if (!d) throw new AppError(503, 'DATABASE_UNAVAILABLE', 'Sandbox database unavailable.'); return d; };
  async function packages(d) {
    if (!d) return { configured: false, salesEnabled: false, packages: empty() };
    const tables = (await d.query("SELECT to_regclass($1) IS NOT NULL AS present", [d.schema + '.vpn_packages'])).rows;
    if (!tables[0]?.present) return { configured: false, salesEnabled: false, packages: empty() };
    const rows = (await d.query('SELECT months, iqd_price, toman_price FROM vpn_packages ORDER BY months')).rows;
    return { configured: true, salesEnabled: false, packages: empty().map(p => {
      const r = rows.find(x => x.months === p.months);
      return r ? { ...p, iqd: r.iqd_price === null ? null : Number(r.iqd_price), toman: r.toman_price === null ? null : Number(r.toman_price) } : p;
    }) };
  }
  async function optional(d, table, sql) {
    const exists = (await d.query("SELECT to_regclass($1) IS NOT NULL AS present", [d.schema + '.' + table])).rows[0]?.present;
    return exists ? { available: true, rows: (await d.query(sql)).rows } : { available: false, rows: [] };
  }
  async function summary(sess) {
    const finance = String(env.WALLET_FINANCE_ADMINS || '').split(',').map(x => x.trim()).filter(Boolean);
    const d = db(), canFinance = finance.length ? finance.includes(sess.user) : sess.user === adminAuth.user;
    const result = {
      mode: 'sandbox-candidate', accounts: accounts.state.status, mailMode: 'sandbox',
      providers: { charter724: { configured: !!c724?.isConfigured(), liveSearch: liveReady, directBooking: false, excluded: true, decision: '2026-12-21: Snapp Trip primary provider' },
        snappTrip: { testSearchConfigured: !!sandbox?.configured, directBooking: false }, hotel: { directBooking: false }, vpn: { salesEnabled: false } },
      bookings: { available: false, rows: [] }, hotelManagement: false, financial: { available: false, rows: [] },
      audit: { available: false, rows: [] }, notifications: { available: false, rows: [] }
    };
    if (!d) return result;
    result.bookings = await optional(d, 'flight_bookings', 'SELECT booking_no,status,mode,provider,total_toman::text,created_at,updated_at FROM flight_bookings ORDER BY created_at DESC LIMIT 50');
    if (canFinance) result.financial = await optional(d, 'wallets', 'SELECT count(*)::text AS wallets,coalesce(sum(available_balance),0)::text AS available_toman,coalesce(sum(reserved_balance),0)::text AS reserved_toman,coalesce(sum(pending_balance),0)::text AS pending_toman FROM wallets');
    result.audit = await optional(d, 'audit_logs', 'SELECT id::text,at,actor_type,action,entity_type FROM audit_logs ORDER BY id DESC LIMIT 50');
    // No reset/verification links or recipient addresses in the central dashboard.
    result.notifications = await optional(d, 'mail_outbox', 'SELECT count(*)::text AS messages FROM mail_outbox');
    return result;
  }
  async function handle(req,res,ctx) {
    const p = new URL(req.url,'http://local').pathname;
    if (!routes.has(p)) return false;
    if (p === '/api/vpn/packages') {
      if (req.method !== 'GET') throw new AppError(405,'METHOD_NOT_ALLOWED','Use GET.');
      ctx.json(res,200,{...(await packages(db())), testOrders: env.VPN_ORDERS_MODE === 'sandbox' && (env.WALLET_ENV || 'sandbox') === 'sandbox'}); return true;   // salesEnabled stays false
    }
    if (!adminAuth.configured) throw new AppError(503,'ADMIN_NOT_CONFIGURED','Admin login is not configured.');
    if (p === '/api/admin/operations') {
      const who = await allow(req, 'reports.read'), sess = { user: who.kind === 'owner' || !who.kind ? who.user : '' };
      if (req.method !== 'GET') throw new AppError(405,'METHOD_NOT_ALLOWED','Use GET.');
      ctx.json(res,200,await summary(sess)); return true;
    }
    const sess = await allow(req, 'vpn.manage'); sess.user = sess.actorId || sess.user;
    if (req.method === 'GET') { ctx.json(res,200,await packages(needDb())); return true; }
    if (req.method !== 'POST') throw new AppError(405,'METHOD_NOT_ALLOWED','Use GET or POST.');
    adminAuth.csrf(req);
    const b = validatePackage(await ctx.readJson(req)), d = needDb();
    if (!(await packages(d)).configured) throw new AppError(503,'VPN_CATALOGUE_NOT_CONFIGURED','Run the isolated catalogue migration first.');
    await d.tx(async c => {
      await c.query('INSERT INTO vpn_packages (months,iqd_price,toman_price) VALUES ($1,$2,$3) ON CONFLICT (months) DO UPDATE SET iqd_price=EXCLUDED.iqd_price,toman_price=EXCLUDED.toman_price,updated_at=now()', [b.months,b.iqd,b.toman]);
      await writeAudit(c,{ actorType:'admin', actorId:sess.user,action:'vpn_catalogue_price',entityType:'vpn_package',entityId:b.months,meta:{iqd:b.iqd,toman:b.toman} });
    });
    ctx.json(res,200,await packages(d)); return true;
  }
  return { owns:p=>routes.has(p), handle };
}
module.exports = { createOpsHandler, validatePackage };
