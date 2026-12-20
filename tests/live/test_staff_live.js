'use strict';
// R6.3 staff access on REAL PostgreSQL, through HTTP: roles, server-side permissions, MFA (TOTP + replay), lockout, session revocation, audit.
//   STAFF_QA_DATABASE_URL=postgres://...@127.0.0.1:5434/miri_staff_qa CONFIRM_DISPOSABLE_LOCAL_DB=yes node --test tests/live/test_staff_live.js
const { test } = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), path = require('node:path'), { spawnSync } = require('node:child_process');
const { createDb } = require('../../server/db/pool'), { runMigrations } = require('../../server/db/migrate');
const { createApp } = require('../../server/app'), { loadConfig } = require('../../server/config'), { hashPassword } = require('../../server/wallet/auth');
const { createWalletHandler } = require('../../server/wallet/handler'), { memoryStore } = require('../../server/wallet/store');
const { createStaffService } = require('../../server/staff/service'), TOTP = require('../../server/staff/totp'), { verifyChain } = require('../../server/customers/audit');

test('staff access: roles, permissions, MFA, lockout, revocation and audit on real PostgreSQL', async () => {
  const url = process.env.STAFF_QA_DATABASE_URL;
  assert.ok(url && process.env.CONFIRM_DISPOSABLE_LOCAL_DB === 'yes', 'Explicit disposable local database required.');
  const parsed = new URL(url); assert.ok(['localhost', '127.0.0.1'].includes(parsed.hostname) && /^\/miri_staff_qa(_[a-z0-9]+)?$/.test(parsed.pathname), 'Only loopback miri_staff_qa databases.');
  const schema = 'sandbox_st_' + crypto.randomBytes(6).toString('hex'), clock = { t: Date.now() }, now = () => clock.t, step = () => { clock.t += 30000; };
  const owner = 'owner-qa-' + crypto.randomBytes(3).toString('hex'), ownerPass = crypto.randomBytes(18).toString('hex'), ownerTotp = TOTP.newSecret(), pepper = crypto.randomBytes(32).toString('hex');
  const env = { DATABASE_URL: url, DB_SCHEMA: schema, SESSION_PEPPER: pepper, WALLET_ENV: 'sandbox', MAIL_MODE: 'sandbox', DB_AUTO_MIGRATE: 'false', BOOKINGS_ENABLED: 'false',
    WALLET_ADMIN_USER: owner, WALLET_ADMIN_PASSWORD_HASH: await hashPassword(ownerPass), WALLET_ADMIN_SECRET: crypto.randomBytes(32).toString('hex'), WALLET_ADMIN_TOTP_SECRET: ownerTotp,
    FRONTEND_URL: 'http://127.0.0.1/', MAIL_LOG_LINKS: 'false', CONFIRM_SANDBOX_OPS_MIGRATION: 'yes' };
  for (const k of Object.keys(process.env)) if (/^(CHARTER724|SNAPP|REDIS|UPSTASH|WALLET_|BOOKINGS_|MAIL_|DATABASE_|DB_|SESSION_|FRONTEND_|ALLOW_LIVE|STAFF_SESSION|PG)/.test(k) && k !== 'STAFF_QA_DATABASE_URL') delete process.env[k];
  Object.assign(process.env, env);
  const db = createDb({ url, schema }); let server, app, own = false;
  const code = (secret, offset = 0) => TOTP.hotp(TOTP.base32Decode(secret), Math.floor(now() / 30000) + offset);
  try {
    await db.query('CREATE SCHEMA ' + schema); own = true;
    await runMigrations(db, { schema }); await runMigrations(db, { schema, dir: path.join(__dirname, '..', '..', 'server', 'db', 'migrations-3c') });
    const mig = spawnSync(process.execPath, ['tools/migrate-ops.js'], { env: process.env, encoding: 'utf8', cwd: path.join(__dirname, '..', '..') });
    assert.equal(mig.status, 0, 'ops migration: ' + mig.stderr); assert.match(mig.stdout, /0007_staff_access\.sql/);
    const wallet = createWalletHandler({ env, store: memoryStore(), now, logger: {} });
    const staffDb = createDb({ url, schema });
    const staff = createStaffService({ db: staffDb, adminAuth: wallet.auth, pepper, env, now });
    app = createApp({ ...loadConfig(env, null), rateLimitPerMin: 100000 }, { candidate: true, trustProxy: true, walletHandler: wallet, staff, env });
    assert.equal((await app.accounts.init()).status, 'ready'); assert.equal((await staff.init()).ready, true);
    server = http.createServer(app.handler); await new Promise(r => server.listen(0, '127.0.0.1', r));
    const base = 'http://127.0.0.1:' + server.address().port;
    const req = async (route, body, extra = {}, ip = '198.51.100.1') => {
      const r = await fetch(base + route, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1', 'CF-Connecting-IP': ip, ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
      const cookies = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
      return { status: r.status, body: await r.json(), cookie: (cookies.find(c => /^mi_(admin|staff)=[^;]/.test(c)) || '').split(';')[0] };
    };
    const as = c => ({ Cookie: c });

    // ---- owner (Super Admin) with MFA ----
    assert.equal((await req('/api/auth/unified-login', { identifier: owner, password: ownerPass }, {}, '203.0.113.10')).status, 401, 'owner without code');
    assert.equal((await req('/api/auth/unified-login', { identifier: owner, password: ownerPass, otp: '000000' }, {}, '203.0.113.10')).status, 401, 'owner wrong code');
    const c1 = code(ownerTotp), o1 = await req('/api/auth/unified-login', { identifier: owner, password: ownerPass, otp: c1 }, {}, '203.0.113.10');
    assert.equal(o1.status, 200); assert.equal(o1.body.role, 'admin'); assert.equal(o1.body.staffRole, 'super_admin'); assert.match(o1.cookie, /^mi_admin=/);
    assert.equal((await req('/api/auth/unified-login', { identifier: owner, password: ownerPass, otp: c1 }, {}, '203.0.113.11')).status, 401, 'owner code replay refused');
    const OWNER = as(o1.cookie);
    const me = await req('/api/admin/me', undefined, OWNER); assert.equal(me.body.role, 'super_admin'); assert.ok(me.body.permissions.includes('staff.manage') && me.body.permissions.includes('wallets.manage'));

    // ---- staff creation rules (server-side ceilings) ----
    const pw = n => 'staff-' + n + '-' + crypto.randomBytes(10).toString('hex');
    const mk = b => req('/api/admin/staff/create', b, OWNER);
    assert.equal((await mk({ username: 'emp.one', displayName: 'Employee One', role: 'employee', permissions: ['wallets.manage'], password: pw('e') })).status, 400, 'owner-only permission refused');
    assert.equal((await mk({ username: 'emp.one', displayName: 'Employee One', role: 'employee', permissions: ['staff.manage'], password: pw('e') })).status, 400, 'staff.manage never grantable');
    assert.equal((await mk({ username: 'emp.one', displayName: 'Employee One', role: 'employee', permissions: ['audit.read'], password: pw('e') })).status, 400, 'outside employee ceiling');
    assert.equal((await mk({ username: 'emp.one', displayName: 'Employee One', role: 'super_admin', password: pw('e') })).status, 400, 'super_admin role cannot be created');
    assert.equal((await mk({ username: 'emp.one', displayName: 'Employee One', role: 'employee', password: 'short' })).status, 400, 'weak password');
    assert.equal((await mk({ username: owner, displayName: 'Clash', role: 'admin', password: pw('x') })).status, 400, 'owner username reserved');
    const empPass = pw('emp'), agentPass = pw('agent'), adminPass = pw('adm');
    const E = await mk({ username: 'emp.one', displayName: 'Employee One', role: 'employee', permissions: ['customers.read', 'bookings.read', 'reports.read'], password: empPass });
    assert.equal(E.status, 200); assert.match(E.body.mfa.otpauth, /^otpauth:\/\/totp\//);
    assert.equal((await mk({ username: 'emp.one', displayName: 'Dup', role: 'agent', password: pw('d') })).status, 409, 'duplicate username');
    const A = await mk({ username: 'agent.one', displayName: 'Agent One', role: 'agent', password: agentPass }); assert.equal(A.status, 200);
    const D = await mk({ username: 'admin.one', displayName: 'Admin One', role: 'admin', password: adminPass }); assert.equal(D.status, 200);
    const row = (await db.query("SELECT password_hash, mfa_secret_enc FROM staff_users WHERE username = 'emp.one'")).rows[0];
    assert.ok(row.password_hash.startsWith('scrypt.') && row.mfa_secret_enc.startsWith('v1:') && !row.mfa_secret_enc.includes(E.body.mfa.secret), 'password hashed, MFA secret encrypted');
    assert.equal((await req('/api/admin/staff', undefined, OWNER)).body.staff.length, 3);

    // ---- staff sign-in: password AND code required; a customer-style failure never reveals which part was wrong ----
    const login = (u, p, secret, ip, off = 0) => req('/api/auth/unified-login', { identifier: u, password: p, otp: secret ? code(secret, off) : '' }, {}, ip);
    assert.equal((await login('emp.one', empPass, null, '203.0.113.20')).status, 401, 'no code');
    assert.equal((await login('emp.one', 'wrong-password-123456', E.body.mfa.secret, '203.0.113.20')).body.error.code, 'INVALID_CREDENTIALS');
    assert.equal((await login('no.such.user', empPass, E.body.mfa.secret, '203.0.113.20')).body.error.code, 'INVALID_CREDENTIALS', 'unknown user looks the same');
    await db.query("UPDATE staff_users SET failed_logins = 0 WHERE username = 'emp.one'");
    const el = await login('emp.one', empPass, E.body.mfa.secret, '203.0.113.21'); assert.equal(el.status, 200); assert.equal(el.body.staffRole, 'employee'); assert.match(el.cookie, /^mi_staff=/);
    const EMP = as(el.cookie);
    // parallel replay of ONE fresh code: exactly one sign-in wins
    step(); const fresh = code(A.body.mfa.secret);
    const race = await Promise.all([1, 2, 3, 4].map(i => req('/api/auth/unified-login', { identifier: 'agent.one', password: agentPass, otp: fresh }, {}, '203.0.113.3' + i)));
    assert.equal(race.filter(r => r.status === 200).length, 1, 'one code = one session: ' + race.map(r => r.status));
    const AGT = as(race.find(r => r.status === 200).cookie);
    step(); const ad = await login('admin.one', adminPass, D.body.mfa.secret, '203.0.113.40'); assert.equal(ad.status, 200); const ADM = as(ad.cookie);

    // ---- server-side permissions ----
    const st = async (h, route, body) => (await req(route, body, h)).status;
    assert.deepEqual((await req('/api/admin/me', undefined, EMP)).body.permissions, ['customers.read', 'bookings.read', 'reports.read']);
    assert.equal(await st(EMP, '/api/admin/customers'), 200);
    assert.equal(await st(EMP, '/api/admin/customers/status', { id: crypto.randomUUID(), status: 'suspended', reason: 'x' }), 403);
    for (const r of ['/api/admin/staff', '/api/admin/audit', '/api/admin/system', '/api/admin/permissions']) assert.equal(await st(EMP, r), 403, 'employee ' + r);
    assert.equal(await st(EMP, '/api/admin/staff/create', { username: 'evil.one', displayName: 'Evil', role: 'admin', password: pw('z') }), 403, 'no self-escalation');
    assert.equal(await st(EMP, '/api/admin/staff/update', { id: E.body.staff.id, role: 'admin' }), 403, 'cannot promote itself');
    assert.equal(await st(EMP, '/api/admin/vpn/packages', { months: 3, iqd: 4000, toman: 250000 }), 403, 'vpn.manage missing');
    assert.equal(await st(EMP, '/api/admin/rates'), 401, 'exchange rates are owner-only');
    assert.equal(await st(EMP, '/api/admin/wallets/search?q=1'), 401, 'wallet money operations are owner-only');
    assert.equal(await st(EMP, '/api/admin/reports/summary'), 200);
    assert.equal((await req('/api/admin/reports/summary', undefined, EMP)).body.wallets, undefined, 'no wallet totals without wallets.read');
    assert.equal(await st(ADM, '/api/admin/audit'), 200); assert.equal(await st(ADM, '/api/admin/system'), 200); assert.ok((await req('/api/admin/reports/summary', undefined, ADM)).body.wallets, 'admin has wallets.read');
    const sys = (await req('/api/admin/system', undefined, ADM)).body; assert.deepEqual(sys.migrations.ops.pending, []); assert.equal(sys.ownerMfa, true); assert.equal(sys.flags.vpnSales, false);
    for (const r of ['/api/admin/staff', '/api/admin/permissions']) assert.equal(await st(ADM, r), 403, 'admin cannot manage staff ' + r);
    assert.equal(await st(ADM, '/api/admin/staff/revoke-sessions', { owner: true }), 403, 'admin cannot end owner sessions');
    assert.equal(await st(ADM, '/api/admin/rates'), 401);
    assert.equal(await st(AGT, '/api/admin/bookings'), 200); assert.equal(await st(AGT, '/api/admin/reports/summary'), 403);
    assert.equal(await st({}, '/api/admin/me'), 401); assert.equal(await st({ Cookie: 'mi_staff=' + 'A'.repeat(43) }, '/api/admin/me'), 401, 'forged staff token');

    // ---- revocation ----
    assert.equal((await req('/api/admin/staff/update', { id: E.body.staff.id, permissions: ['customers.read'] }, OWNER)).status, 200);
    assert.equal(await st(EMP, '/api/admin/me'), 401, 'reduced permissions end the session');
    assert.equal((await req('/api/admin/staff/update', { id: A.body.staff.id, status: 'disabled' }, OWNER)).status, 200);
    assert.equal(await st(AGT, '/api/admin/bookings'), 401, 'disabled account: session ended');
    step(); assert.equal((await login('agent.one', agentPass, A.body.mfa.secret, '203.0.113.50')).status, 401, 'disabled account cannot sign in');
    assert.equal((await req('/api/admin/staff/revoke-sessions', { id: D.body.staff.id }, OWNER)).body.revoked, 1); assert.equal(await st(ADM, '/api/admin/audit'), 401);
    // owner revokes ALL owner sessions -> old owner cookie dead everywhere (staff API, operations, owner-only wallet routes)
    assert.equal((await req('/api/admin/staff/revoke-sessions', { owner: true }, OWNER)).status, 200);
    for (const r of ['/api/admin/me', '/api/admin/operations', '/api/admin/rates']) assert.equal(await st(OWNER, r), 401, 'revoked owner cookie ' + r);
    step(); const o2 = await req('/api/auth/unified-login', { identifier: owner, password: ownerPass, otp: code(ownerTotp) }, {}, '203.0.113.12'); assert.equal(o2.status, 200);
    const OWNER2 = as(o2.cookie); assert.equal(await st(OWNER2, '/api/admin/operations'), 200);
    // credentials reset: new MFA secret, old one useless
    const reset = await req('/api/admin/staff/reset-credentials', { id: D.body.staff.id, password: pw('adm2') }, OWNER2); assert.equal(reset.status, 200); assert.notEqual(reset.body.mfa.secret, D.body.mfa.secret);

    // ---- staff logout ----
    step(); const el2 = await login('emp.one', empPass, E.body.mfa.secret, '203.0.113.22'); assert.equal(el2.status, 200);
    assert.equal(await st(as(el2.cookie), '/api/admin/session/logout', {}), 200); assert.equal(await st(as(el2.cookie), '/api/admin/me'), 401, 'logged out');

    // ---- account lockout after 5 wrong passwords (different IPs: the per-account lock, not the IP throttle) ----
    for (let i = 0; i < 5; i++) assert.equal((await req('/api/auth/unified-login', { identifier: 'emp.one', password: 'wrong-password-' + i + 'xxxxxx', otp: '123456' }, {}, '192.0.2.' + (10 + i))).status, 401);
    step(); const locked = await login('emp.one', empPass, E.body.mfa.secret, '192.0.2.99'); assert.equal(locked.status, 429); assert.equal(locked.body.error.code, 'ACCOUNT_LOCKED');

    // ---- audit trail ----
    const actions = (await db.query("SELECT action, count(*)::int AS n FROM audit_logs WHERE action LIKE 'staff_%' OR action LIKE 'owner_%' GROUP BY action")).rows.reduce((m, r) => (m[r.action] = r.n, m), {});
    for (const a of ['staff_created', 'staff_login', 'staff_updated', 'staff_sessions_revoked', 'owner_sessions_revoked', 'staff_credentials_reset']) assert.ok(actions[a] >= 1, 'audit ' + a);
    assert.equal(actions.staff_created, 3);
    assert.equal((await verifyChain(db)).ok, true, 'audit hash chain intact');
    await staffDb.close();
  } finally {
    if (server) await new Promise(r => server.close(r));
    if (app && app.accounts.db) await app.accounts.db.close();
    try { if (own) await db.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await db.close(); }
  }
});
