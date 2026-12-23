'use strict';
// R7.0 option C on REAL PostgreSQL, production runtime shape (candidate + ownerOnly) with ACCOUNTS_MODE=test and MAIL_DELIVERY=resend
// (Resend's own test sender, no domain). The Resend HTTPS API is replaced by a recorder, so every e-mail that WOULD leave is checked:
//   listed customer: register -> real verification mail -> verify -> sign in -> forgot -> reset mail -> reset -> old password refused, new works
//   unlisted address: register / sign in / reset refused; staff + agent sign in with password + MFA, only within their permissions;
//   owner test e-mail tool; customer mail (links) unreadable by anyone; commerce still closed for every role.
//   ACCOPEN_QA_DATABASE_URL=postgres://...@127.0.0.1:5434/miri_accopen_qa CONFIRM_DISPOSABLE_LOCAL_DB=yes node --test tests/live/test_accounts_open_live.js
const { test } = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), path = require('node:path');
const { createDb } = require('../../server/db/pool'), { runMigrations } = require('../../server/db/migrate');
const { createApp } = require('../../server/app'), { loadConfig } = require('../../server/config'), { hashPassword } = require('../../server/wallet/auth');
const { createWalletHandler } = require('../../server/wallet/handler'), { memoryStore } = require('../../server/wallet/store'), TOTP = require('../../server/staff/totp');
const { ownerReleaseProblems } = require('../../server/owner-release-guard');

test('option C (test stage): real-mail sign-up, verification, password reset; staff/agent sign-in; commerce closed', async () => {
  const url = process.env.ACCOPEN_QA_DATABASE_URL;
  require('../helpers/qa-db').assertDisposableDb(url, /^\/miri_accopen_qa(_[a-z0-9]+)?$/);
  const schema = 'sandbox_ac_' + crypto.randomBytes(6).toString('hex'), owner = 'owner-ac-' + crypto.randomBytes(3).toString('hex'), ownerPass = 'pw-' + crypto.randomBytes(16).toString('hex'), totp = TOTP.newSecret();
  const listed = 'owner.inbox+' + crypto.randomBytes(3).toString('hex') + '@example.com', outsider = 'stranger-' + crypto.randomBytes(3).toString('hex') + '@example.com';
  let last = {}; const code = async (secret) => { let st = Math.floor(Date.now() / 30000); while (st <= (last[secret] || 0)) { await new Promise(r => setTimeout(r, 500)); st = Math.floor(Date.now() / 30000); } last[secret] = st; return TOTP.hotp(TOTP.base32Decode(secret), st); };
  const KEY = 're_' + crypto.randomBytes(16).toString('hex');
  const env = { DATABASE_URL: url, DB_SCHEMA: schema, SESSION_PEPPER: crypto.randomBytes(32).toString('hex'), WALLET_ENV: 'sandbox', MAIL_MODE: 'sandbox', DB_AUTO_MIGRATE: 'false', WALLET_ADMIN_MONEY_OPS: 'true',
    BOOKINGS_ENABLED: 'false', OWNER_ADMIN_WRITES: 'yes', VPN_ORDERS_MODE: 'off', BOOKING_PII_KEY: crypto.randomBytes(32).toString('hex'), ACCOUNTS_MODE: 'test', ACCOUNTS_TEST_EMAILS: listed,
    MAIL_DELIVERY: 'resend', MAIL_API_KEY: KEY, MAIL_FROM: 'Miri Iran <onboarding@resend.dev>',
    WALLET_ADMIN_USER: owner, WALLET_ADMIN_PASSWORD_HASH: await hashPassword(ownerPass), WALLET_ADMIN_SECRET: crypto.randomBytes(32).toString('hex'), WALLET_ADMIN_TOTP_SECRET: totp, FRONTEND_URL: 'https://miri-iran-v6.onrender.com', MAIL_LOG_LINKS: 'false' };
  // the production guard accepts exactly this shape (with the production DB URL) and refuses open sign-up with the resend.dev test sender
  const prodShape = { ...env, DB_SCHEMA: 'sandbox', OWNER_ONLY_RELEASE: 'yes', RENDER: 'true', DATABASE_SSL: 'auto', ALLOW_LIVE_TRANSACTIONS: 'false', WALLET_SANDBOX_SELF_DEPOSIT: 'false', WALLET_PAYMENT_PROVIDER: 'sandbox', SESSION_PEPPER: 'a'.repeat(64), BOOKING_PII_KEY: 'b'.repeat(64), WALLET_ADMIN_SECRET: 'c'.repeat(64), WALLET_ADMIN_TOTP_SECRET: 'A'.repeat(32),
    DATABASE_URL: 'postgresql://u:p@ep-silent-surf-bf0uqfrv.c-5.us-west-2.aws.neon.tech/neondb?sslmode=verify-full' };
  assert.deepEqual(ownerReleaseProblems(prodShape), []);
  assert.ok(ownerReleaseProblems({ ...prodShape, ACCOUNTS_MODE: 'open' }).some(x => /own verified domain/.test(x)), 'open needs a real domain');
  assert.ok(ownerReleaseProblems({ ...prodShape, MAIL_DELIVERY: 'off' }).some(x => /needs real e-mail/.test(x)));
  assert.ok(ownerReleaseProblems({ ...prodShape, ACCOUNTS_TEST_EMAILS: '' }).some(x => /ACCOUNTS_TEST_EMAILS/.test(x)));
  for (const k of Object.keys(process.env)) if (/^(CHARTER724|SNAPP|REDIS|UPSTASH|WALLET_|BOOKINGS_|BOOKING_|MAIL_|DATABASE_|DB_|SESSION_|FRONTEND_|ALLOW_LIVE|VPN_|TELECOM_|PG|CANDIDATE_|OWNER_|ACCOUNTS_)/.test(k)) delete process.env[k];
  Object.assign(process.env, env);
  const mails = [];   // what Resend would receive
  const mailFetch = async (u, init) => { assert.equal(u, 'https://api.resend.com/emails'); assert.equal(init.headers.Authorization, 'Bearer ' + KEY); mails.push(JSON.parse(init.body)); return { status: 200, json: async () => ({ id: 'x' }) }; };
  const db = createDb({ url, schema }); let server, app, own = false;
  try {
    await db.query('CREATE SCHEMA ' + schema); own = true;
    for (const dir of [undefined, path.join(__dirname, '..', '..', 'server', 'db', 'migrations-3c'), path.join(__dirname, '..', '..', 'server', 'db', 'migrations-ops')]) await runMigrations(db, { schema, dir });
    const wallet = createWalletHandler({ env, store: memoryStore(), logger: {} });
    app = createApp({ ...loadConfig(env, null), mode: 'demo', allowLiveTransactions: false, serveStatic: false, rateLimitPerMin: 100000 }, { candidate: true, ownerOnly: true, trustProxy: false, walletHandler: wallet, env, mailFetch });
    assert.equal((await app.accounts.init()).status, 'ready'); assert.ok((await app.staff.init()).ready);
    const worker = app.accounts.mailDelivery; assert.ok(worker, 'real mail worker running'); worker.stop(); await worker.tick();   // test drives the worker
    server = http.createServer(app.handler); await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port;
    const api = async (p, b, h = {}) => { const r = await fetch(base + p, { method: b === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1', ...h }, body: b === undefined ? undefined : JSON.stringify(b) });
      const ck = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).find(c => /^mi_(admin|staff)=[^;]/.test(c)); let j = null; try { j = await r.json(); } catch (_) { /* */ } return { status: r.status, body: j, cookie: ck ? ck.split(';')[0] : '' }; };
    const deliver = async () => { const n = mails.length; await worker.tick(); return mails.slice(n); };
    const tokenIn = (m, kind) => { const x = new RegExp('https://miri-iran-v6\\.onrender\\.com/?#/' + kind + '/([A-Za-z0-9_-]{20,})').exec(m.text); assert.ok(x, kind + ' link in mail'); return x[1]; };
    const h0 = (await api('/api/health')).body; assert.equal(h0.accounts, 'test'); assert.equal(h0.payments, false);

    // ---- unlisted address: nothing opens ----
    const pw1 = 'First-pass-' + crypto.randomBytes(6).toString('hex'), pw2 = 'Second-pass-' + crypto.randomBytes(6).toString('hex');
    assert.equal((await api('/api/auth/register', { fullName: 'Stranger', email: outsider, password: pw1, lang: 'ar' })).status, 403);
    assert.equal((await api('/api/auth/forgot-password', { email: outsider })).status, 403);
    // R7.3: the refusal names its reason (code), and a mistyped form is reported on its fields before the test-list check
    assert.equal((await api('/api/auth/register', { fullName: 'Stranger', email: outsider, password: pw1, lang: 'ar' })).body.error.code, 'ACCOUNTS_NOT_OPEN');
    { const bad = await api('/api/auth/register', { fullName: 'S', email: 'not-an-email', phone: '12', password: 'short', lang: 'ar' }); assert.equal(bad.status, 400);
      assert.deepEqual(Object.keys(bad.body.error.fields).sort(), ['email', 'fullName', 'password', 'phone']); assert.equal(bad.body.error.fields.password, 'too_short');
      assert.ok(!/stack|at |sql|postgres/i.test(JSON.stringify(bad.body)), 'no server detail in the answer'); }
    assert.equal((await api('/api/auth/forgot-password', { email: 'x@' })).body.error.code, 'VALIDATION');
    assert.equal((await api('/api/auth/unified-login', { identifier: outsider, password: pw1 })).status, 401);
    assert.equal((await deliver()).length, 0, 'no mail for unlisted addresses');

    // ---- listed customer: full real-mail cycle ----
    const reg = await api('/api/auth/register', { fullName: 'Owner Test Customer', email: listed, password: pw1, lang: 'fa' }); assert.equal(reg.status, 200, JSON.stringify(reg.body));
    let out = await deliver(); assert.equal(out.length, 1); assert.deepEqual(out[0].to, [listed]); assert.equal(out[0].from, 'Miri Iran <onboarding@resend.dev>'); assert.match(out[0].subject, /\S/); assert.ok(out[0].text.includes('\n') && !out[0].text.includes('\\n'), 'real line breaks');
    const vt = tokenIn(out[0], 'verify');
    assert.notEqual((await api('/api/auth/unified-login', { identifier: listed, password: pw1 })).status, 200, 'unverified e-mail cannot sign in');
    assert.equal((await api('/api/auth/verify-email', { token: vt })).status, 200);
    assert.notEqual((await api('/api/auth/verify-email', { token: vt })).status, 200, 'verification link works once');
    const li = await api('/api/auth/unified-login', { identifier: listed, password: pw1 }); assert.equal(li.status, 200, JSON.stringify(li.body)); assert.equal(li.body.role, 'customer');
    const bearer = { Authorization: 'Bearer ' + li.body.token };
    const me = await api('/api/me', undefined, bearer); assert.equal(me.status, 200); assert.equal(me.body.customer ? me.body.customer.email : me.body.email, listed);
    assert.equal((await api('/api/wallet/me', undefined, bearer)).status, 200, 'customer sees own wallet');
    assert.equal((await api('/api/auth/forgot-password', { email: listed })).status, 200);
    out = await deliver(); assert.equal(out.length, 1); const rt = tokenIn(out[0], 'reset');
    assert.equal((await api('/api/auth/reset-password', { token: rt, password: pw2 })).status, 200);
    assert.notEqual((await api('/api/auth/unified-login', { identifier: listed, password: pw1 })).status, 200, 'old password refused');
    const li2 = await api('/api/auth/unified-login', { identifier: listed, password: pw2 }); assert.equal(li2.status, 200);
    assert.notEqual((await api('/api/me', undefined, bearer)).status, 200, 'reset ends the old session');
    // ---- customer cannot buy anything or reach admin ----
    const b2 = { Authorization: 'Bearer ' + li2.body.token };
    for (const p of ['/api/bookings', '/api/telecom/orders', '/api/taxi/requests', '/api/vpn/orders', '/api/wallet/me/deposit-intents', '/api/wallet/me/sandbox-deposit']) assert.equal((await api(p, {}, b2)).status, 403, p);
    assert.equal((await api('/api/admin/customers', undefined, b2)).status, 401);

    // ---- owner: sign in, create an agent, test e-mail tool, customer mail unreadable ----
    const L = await api('/api/auth/unified-login', { identifier: owner, password: ownerPass, otp: await code(totp) }); assert.equal(L.status, 200); const O = { Cookie: L.cookie };
    const ag = await api('/api/admin/staff/create', { username: 'qa.ac.agent', displayName: 'Agent', role: 'agent', permissions: ['bookings.read', 'customers.read'], password: 'agent-' + crypto.randomBytes(10).toString('hex') }, O);
    assert.equal(ag.status, 200, JSON.stringify(ag.body));
    const agPass = 'agent-pass-' + crypto.randomBytes(8).toString('hex'), rc = await api('/api/admin/staff/reset-credentials', { id: ag.body.staff.id, password: agPass }, O); assert.equal(rc.status, 200, JSON.stringify(rc.body));
    assert.equal((await api('/api/admin/sandbox/outbox', undefined, O)).status, 403, 'nobody reads customer mail once accounts exist');
    const ms = await api('/api/admin/mail/status', undefined, O); assert.equal(ms.status, 200); assert.equal(ms.body.delivery, 'resend'); assert.equal(ms.body.testSender, true); assert.ok(!JSON.stringify(ms.body).includes(KEY));
    assert.equal((await api('/api/admin/mail/test', { to: outsider }, O)).status, 400, 'test mail only to the owner list');
    const n0 = mails.length; assert.equal((await api('/api/admin/mail/test', { to: listed, lang: 'en' }, O)).status, 200); assert.equal(mails.length, n0 + 1); assert.deepEqual(mails[n0].to, [listed]);
    // ---- agent: password + MFA, limited permissions ----
    const AG = await api('/api/auth/unified-login', { identifier: 'qa.ac.agent', password: agPass, otp: await code(rc.body.mfa.secret) }); assert.equal(AG.status, 200, JSON.stringify(AG.body)); const A = { Cookie: AG.cookie };
    assert.equal((await api('/api/admin/me', undefined, A)).status, 200);
    assert.equal((await api('/api/admin/customers', undefined, A)).status, 200, 'agent reads customers (granted)');
    assert.equal((await api('/api/admin/staff/create', { username: 'x.y.z', displayName: 'X', role: 'agent', permissions: [], password: 'p'.repeat(20) }, A)).status, 403, 'agent cannot create staff');
    assert.equal((await api('/api/admin/settings/commission', { type: 'none', refundable: true }, A)).status, 403, 'agent cannot change commission');
    assert.notEqual((await api('/api/admin/mail/status', undefined, A)).status, 200, 'mail tool is owner-only');
    assert.notEqual((await api('/api/admin/wallet/deposit', { customerNo: 'MI-X', amountToman: 1, currency: 'IRT', reason: 'nope' }, { ...A, 'Idempotency-Key': 'ac-dep-1' })).status, 200, 'agent cannot move money');
    for (const p of ['/api/bookings', '/api/telecom/orders', '/api/vpn/orders']) assert.equal((await api(p, {}, A)).status, 403, p);
    // ---- R7.1 account lifecycle: duplicates, role routing, password change, sign-out, disable / re-enable ----
    assert.equal(AG.body.role, 'admin', 'staff sign-in routes to the admin panel'); assert.equal(L.body.role, 'admin', 'owner sign-in routes to the admin panel'); assert.equal(li2.body.role, 'customer', 'customer stays in the customer area');
    const n1 = mails.length, dup = await api('/api/auth/register', { fullName: 'Again', email: listed.toUpperCase(), password: 'Another-pass-123456', lang: 'ar' });
    assert.equal(dup.status, 200, 'duplicate sign-up answers like a new one (no account discovery)');
    assert.equal((await db.query('SELECT count(*)::int n FROM customers WHERE email_norm = $1', [listed])).rows[0].n, 1, 'no duplicate account');
    out = await deliver(); assert.equal(out.length, 1); assert.equal(mails.length, n1 + 1); assert.ok(!/#\/verify\//.test(out[0].text), 'the owner of the address is told an account exists (no new activation link)');
    const s2 = await api('/api/auth/unified-login', { identifier: listed, password: pw2 }), D2 = { Authorization: 'Bearer ' + s2.body.token };   // a second device
    assert.equal((await api('/api/me/change-password', { currentPassword: 'wrong-password-1', newPassword: 'Third-pass-' + crypto.randomBytes(4).toString('hex') }, b2)).status, 403, 'current password required');
    const pw3 = 'Third-pass-' + crypto.randomBytes(6).toString('hex');
    assert.equal((await api('/api/me/change-password', { currentPassword: pw2, newPassword: pw3 }, b2)).status, 200);
    assert.equal((await api('/api/me', undefined, b2)).status, 200, 'this device stays signed in');
    assert.equal((await api('/api/me', undefined, D2)).status, 401, 'other devices are signed out after a password change');
    assert.notEqual((await api('/api/auth/unified-login', { identifier: listed, password: pw2 })).status, 200, 'old password refused');
    assert.equal((await api('/api/auth/logout', {}, b2)).status, 200); assert.equal((await api('/api/me', undefined, b2)).status, 401, 'signed out');
    const s3 = await api('/api/auth/unified-login', { identifier: listed, password: pw3 }), D3 = { Authorization: 'Bearer ' + s3.body.token };
    const cid = (await db.query('SELECT id FROM customers WHERE email_norm = $1', [listed])).rows[0].id;
    assert.equal((await api('/api/admin/customers/status', { customerId: cid, status: 'suspended', reason: 'test' }, A)).status, 403, 'an agent cannot disable customers');
    assert.equal((await api('/api/admin/customers/status', { customerId: cid, status: 'suspended', reason: 'test' }, O)).status, 200);
    assert.equal((await api('/api/me', undefined, D3)).status, 401, 'disabling ends the customer sessions');
    assert.notEqual((await api('/api/auth/unified-login', { identifier: listed, password: pw3 })).status, 200, 'disabled account cannot sign in');
    assert.equal((await api('/api/admin/customers/status', { customerId: cid, status: 'active', reason: 'test' }, O)).status, 200);
    assert.equal((await api('/api/auth/unified-login', { identifier: listed, password: pw3 })).status, 200, 're-enabled account signs in again');
    assert.equal((await api('/api/auth/unified-login', { identifier: 'qa.ac.agent', password: agPass })).status, 401, 'staff always need the MFA code');
    // no secret or link in what the server wrote to the audit trail
    const aud = JSON.stringify((await db.query('SELECT meta FROM audit_logs')).rows); assert.ok(!aud.includes(KEY) && !aud.includes(rt) && !aud.includes(vt));
  } finally {
    if (app && app.accounts.mailDelivery) app.accounts.mailDelivery.stop();
    if (server) await new Promise(r => server.close(r)); if (app && app.accounts.db) await app.accounts.db.close();
    try { if (own) await db.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await db.close(); }
  }
});
