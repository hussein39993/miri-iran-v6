'use strict';
// R6.4 CP7-VPN orders on REAL PostgreSQL through HTTP: wallet payment, no double charge, unknown outcomes, recovery, secure delivery, refunds, permissions.
//   VPN_QA_DATABASE_URL=postgres://...@127.0.0.1:5434/miri_vpn_qa CONFIRM_DISPOSABLE_LOCAL_DB=yes node --test tests/live/test_vpn_live.js
const { test } = require('node:test'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), path = require('node:path');
const { createDb } = require('../../server/db/pool'), { runMigrations } = require('../../server/db/migrate');
const { createApp } = require('../../server/app'), { loadConfig } = require('../../server/config'), { hashPassword } = require('../../server/wallet/auth');
const { createWalletHandler } = require('../../server/wallet/handler'), { memoryStore } = require('../../server/wallet/store'), TOTP = require('../../server/staff/totp');
const { MockVpnProvider } = require('../../server/vpn/provider'), { createLedgerService } = require('../../server/ledger/service'), { repo: ledgerRepo } = require('../../server/ledger/repo'), { loadLedgerConfig } = require('../../server/ledger/config');

async function boot(url, { mode = 'sandbox' } = {}) {
  const schema = 'sandbox_vp_' + crypto.randomBytes(6).toString('hex'), owner = 'owner-vpn-' + crypto.randomBytes(3).toString('hex'), ownerPass = crypto.randomBytes(18).toString('hex');
  const env = { DATABASE_URL: url, DB_SCHEMA: schema, SESSION_PEPPER: crypto.randomBytes(32).toString('hex'), WALLET_ENV: 'sandbox', MAIL_MODE: 'sandbox', DB_AUTO_MIGRATE: 'false', BOOKINGS_ENABLED: 'false',
    WALLET_ADMIN_USER: owner, WALLET_ADMIN_PASSWORD_HASH: await hashPassword(ownerPass), WALLET_ADMIN_SECRET: crypto.randomBytes(32).toString('hex'), FRONTEND_URL: 'http://127.0.0.1/', MAIL_LOG_LINKS: 'false', VPN_ORDERS_MODE: mode };
  for (const k of Object.keys(process.env)) if (/^(CHARTER724|SNAPP|REDIS|UPSTASH|WALLET_|BOOKINGS_|MAIL_|DATABASE_|DB_|SESSION_|FRONTEND_|ALLOW_LIVE|VPN_|PG)/.test(k)) delete process.env[k];
  Object.assign(process.env, env);
  const db = createDb({ url, schema }); await db.query('CREATE SCHEMA ' + schema);
  for (const dir of [undefined, path.join(__dirname, '..', '..', 'server', 'db', 'migrations-3c'), path.join(__dirname, '..', '..', 'server', 'db', 'migrations-ops')]) await runMigrations(db, { schema, dir });
  const provider = new MockVpnProvider(), wallet = createWalletHandler({ env, store: memoryStore(), logger: {} });
  const app = createApp({ ...loadConfig(env, null), rateLimitPerMin: 100000 }, { candidate: true, trustProxy: false, walletHandler: wallet, env, vpnProvider: provider });
  assert.equal((await app.accounts.init()).status, 'ready'); assert.equal((await app.staff.init()).ready, true);
  const server = http.createServer(app.handler); await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const req = async (route, body, extra = {}) => { const r = await fetch(base + route, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Miri-Admin': '1', ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
    const ck = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).find(c => /^mi_(admin|staff)=[^;]/.test(c)); return { status: r.status, body: await r.json(), cookie: ck ? ck.split(';')[0] : '' }; };
  const ledger = createLedgerService({ db, repo: ledgerRepo, cfg: loadLedgerConfig({}) });
  const close = async () => { await new Promise(r => server.close(r)); if (app.accounts.db) await app.accounts.db.close(); try { await db.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await db.close(); } };
  return { db, app, req, provider, ledger, owner, ownerPass, close };
}

test('VPN orders: wallet payment, idempotency, recovery, delivery, refunds and permissions on real PostgreSQL', async () => {
  const url = process.env.VPN_QA_DATABASE_URL;
  require('../helpers/qa-db').assertDisposableDb(url, /^\/miri_vpn_qa(_[a-z0-9]+)?$/);
  const T = await boot(url), { db, req, provider, ledger } = T;
  try {
    const o = await req('/api/auth/unified-login', { identifier: T.owner, password: T.ownerPass }); assert.equal(o.status, 200); const OWNER = { Cookie: o.cookie };
    assert.equal((await req('/api/admin/vpn/packages', { months: 1, iqd: 5000, toman: 300000 }, OWNER)).status, 200);
    assert.equal((await req('/api/admin/vpn/packages', { months: 3, iqd: 12000, toman: 800000 }, OWNER)).status, 200);
    const cat = (await req('/api/vpn/packages')).body; assert.equal(cat.salesEnabled, false); assert.equal(cat.testOrders, true);
    const mkCustomer = async tag => {
      const email = 'vpn-' + tag + '-' + crypto.randomBytes(3).toString('hex') + '@example.com', pw = crypto.randomBytes(16).toString('hex');
      assert.equal((await req('/api/auth/register', { fullName: 'VPN ' + tag, email, password: pw, lang: 'en' })).status, 200);
      const mail = (await db.query("SELECT body FROM mail_outbox WHERE to_email=$1 AND template='verify'", [email])).rows[0].body;
      assert.equal((await req('/api/auth/verify-email', { token: mail.match(/#\/verify\/([A-Za-z0-9_-]{43})/)[1] })).status, 200);
      const l = await req('/api/auth/unified-login', { identifier: email, password: pw }); assert.equal(l.status, 200);
      const c = (await db.query('SELECT id, customer_no FROM customers WHERE email_norm = $1', [email])).rows[0];
      return { ...c, H: { Authorization: 'Bearer ' + l.body.token } };
    };
    const fund = (c, amount) => ledger.deposit({ actor: { type: 'admin', id: 'qa' }, ctx: {}, idemKey: 'fund-' + crypto.randomBytes(6).toString('hex'), target: { customerNo: c.customer_no }, amount, reference: null, description: 'qa funding' });
    const bal = async c => (await db.query('SELECT available_balance::bigint a, reserved_balance::bigint r FROM wallets WHERE customer_id = $1', [c.id])).rows.map(x => ({ a: Number(x.a), r: Number(x.r) }))[0];
    const order = (c, body, key) => req('/api/vpn/orders', body, { ...c.H, 'Idempotency-Key': key || 'k-' + crypto.randomBytes(8).toString('hex') });
    const A = await mkCustomer('a'), B = await mkCustomer('b');

    // validation, price protection, funds
    assert.equal((await req('/api/vpn/orders', { months: 1, expectedPriceToman: 300000 }, A.H)).body.error.code, 'IDEMPOTENCY_KEY_REQUIRED', 'no key header');
    assert.equal((await order(A, { months: 2, expectedPriceToman: 1 })).status, 400);
    assert.equal((await order(A, { months: 6, expectedPriceToman: 1 })).body.error.code, 'PACKAGE_UNAVAILABLE', 'no price yet');
    const pc = await order(A, { months: 1, expectedPriceToman: 250000 }); assert.equal(pc.body.error.code, 'PRICE_CHANGED'); assert.equal(pc.body.error.fields.newPriceToman, 300000);
    const nf = await order(A, { months: 1, expectedPriceToman: 300000 }); assert.equal(nf.status, 409); assert.equal(nf.body.error.code, 'INSUFFICIENT_FUNDS');
    assert.equal((await db.query('SELECT count(*)::int n FROM vpn_orders')).rows[0].n, 0, 'nothing written on insufficient funds');
    assert.equal((await req('/api/vpn/orders', { months: 1, expectedPriceToman: 300000 }, { 'Idempotency-Key': 'k-anon-123456' })).status, 401, 'customers only');

    // success: delivered, captured once
    await fund(A, 1000000); const ok1 = await order(A, { months: 1, expectedPriceToman: 300000 }, 'order-key-0001');
    assert.equal(ok1.status, 200); assert.equal(ok1.body.status, 'delivered'); assert.equal(ok1.body.sandbox, true);
    assert.deepEqual(await bal(A), { a: 700000, r: 0 });
    const rep = await order(A, { months: 1, expectedPriceToman: 300000 }, 'order-key-0001'); assert.equal(rep.body.idempotentReplay, true); assert.equal(rep.body.orderNo, ok1.body.orderNo); assert.deepEqual(await bal(A), { a: 700000, r: 0 }, 'replay charges nothing');
    assert.equal((await order(A, { months: 3, expectedPriceToman: 800000 }, 'order-key-0001')).body.error.code, 'IDEMPOTENCY_KEY_REUSED');
    // secure delivery
    const row = (await db.query('SELECT delivery_enc FROM vpn_orders WHERE order_no = $1', [ok1.body.orderNo])).rows[0]; assert.ok(row.delivery_enc.startsWith('v1:') && !row.delivery_enc.includes('PrivateKey'), 'encrypted at rest');
    const dl = await req('/api/vpn/orders/' + ok1.body.orderNo + '/delivery', undefined, A.H); assert.equal(dl.status, 200); assert.match(dl.body.config, /SANDBOX ONLY - not a working VPN/);
    assert.equal((await req('/api/vpn/orders/' + ok1.body.orderNo + '/delivery', undefined, B.H)).status, 404, 'other customer cannot read it');
    assert.equal((await req('/api/vpn/orders', undefined, B.H)).body.orders.length, 0);

    // ten parallel requests, one key -> one order, one charge, one provider call
    await fund(B, 2000000); const calls0 = provider.calls.filter(c => c[0] === 'create').length;
    const par = await Promise.all(Array.from({ length: 10 }, () => order(B, { months: 1, expectedPriceToman: 300000 }, 'parallel-key-01')));
    assert.ok(par.every(r => r.status === 200), JSON.stringify(par.map(r => r.status))); assert.equal(new Set(par.map(r => r.body.orderNo)).size, 1);
    assert.deepEqual(await bal(B), { a: 1700000, r: 0 }); assert.equal(provider.calls.filter(c => c[0] === 'create').length - calls0, 1);
    // parallel different keys, money for exactly 5 more (1,700,000 / 300,000 = 5 rest 200,000)
    const many = await Promise.all(Array.from({ length: 8 }, () => order(B, { months: 1, expectedPriceToman: 300000 })));
    assert.equal(many.filter(r => r.status === 200).length, 5, JSON.stringify(many.map(r => r.body.error ? r.body.error.code : r.status)));
    assert.equal(many.filter(r => r.body.error && r.body.error.code === 'INSUFFICIENT_FUNDS').length, 3); assert.deepEqual(await bal(B), { a: 200000, r: 0 });

    // definite rejection -> money released
    const C = await mkCustomer('c'); await fund(C, 1000000);
    provider.o.defaults.create = 'reject'; const rj = await order(C, { months: 1, expectedPriceToman: 300000 }); provider.o.defaults.create = undefined;
    assert.equal(rj.body.status, 'failed'); assert.deepEqual(await bal(C), { a: 1000000, r: 0 });
    // unknown outcome -> money stays reserved (30-day hold), generic expiry leaves it, recovery delivers once
    provider.o.defaults.create = 'late_success'; const un = await order(C, { months: 1, expectedPriceToman: 300000 }); provider.o.defaults.create = undefined;
    assert.equal(un.body.status, 'provision_unknown'); assert.deepEqual(await bal(C), { a: 700000, r: 300000 });
    const far = (await db.query("SELECT r.expires_at > now() + interval '29 days' AS far FROM vpn_orders o JOIN wallet_reservations r ON r.id = o.reservation_id WHERE o.order_no = $1", [un.body.orderNo])).rows[0].far; assert.equal(far, true);
    await ledger.releaseExpired({ limit: 200 }); assert.deepEqual(await bal(C), { a: 700000, r: 300000 }, 'expiry job does not release an unknown order');
    const rec = await T.app.vpn().recover({}); assert.deepEqual(rec.find(x => x.orderNo === un.body.orderNo).status, 'delivered');
    assert.deepEqual(await bal(C), { a: 700000, r: 0 }); await T.app.vpn().recover({}); assert.deepEqual(await bal(C), { a: 700000, r: 0 }, 'recovery twice = captured once');

    // admin: employee with vpn.manage lists orders (no delivery data) but cannot refund; owner refunds once
    const empPw = 'vpn-desk-pw-' + crypto.randomBytes(8).toString('hex');
    const st = await req('/api/admin/staff/create', { username: 'vpn.desk', displayName: 'VPN Desk', role: 'employee', permissions: ['vpn.manage'], password: empPw }, OWNER);
    assert.equal(st.status, 200); const sec = st.body.mfa.secret;
    const el = await req('/api/auth/unified-login', { identifier: 'vpn.desk', password: empPw, otp: TOTP.hotp(TOTP.base32Decode(sec), Math.floor(Date.now() / 30000)) }); assert.equal(el.status, 200);
    const EMP = { Cookie: el.cookie }, list = await req('/api/admin/vpn/orders', undefined, EMP);
    assert.equal(list.status, 200); assert.ok(list.body.orders.length >= 8); assert.ok(!JSON.stringify(list.body).includes('PrivateKey') && !JSON.stringify(list.body).includes('delivery_enc'));
    assert.equal((await req('/api/admin/vpn/orders/refund', { orderNo: ok1.body.orderNo, reason: 'customer request' }, EMP)).status, 403, 'refund is owner-only');
    assert.equal((await req('/api/admin/vpn/orders/refund', { orderNo: ok1.body.orderNo }, OWNER)).status, 400, 'reason required');
    const rf = await req('/api/admin/vpn/orders/refund', { orderNo: ok1.body.orderNo, reason: 'customer request' }, OWNER); assert.equal(rf.status, 200); assert.equal(rf.body.status, 'refunded');
    assert.deepEqual(await bal(A), { a: 1000000, r: 0 }); assert.ok(provider.calls.some(c => c[0] === 'revoke'));
    assert.equal((await req('/api/admin/vpn/orders/refund', { orderNo: ok1.body.orderNo, reason: 'again' }, OWNER)).body.idempotentReplay, true); assert.deepEqual(await bal(A), { a: 1000000, r: 0 }, 'refund once');
    assert.equal((await req('/api/vpn/orders/' + ok1.body.orderNo + '/delivery', undefined, A.H)).status, 409, 'refunded = no delivery');

    // notifications (R6.6): one per event, in the customer's own list
    const kinds = async c => (await db.query('SELECT kind, count(*)::int n FROM customer_notifications WHERE customer_id = $1 GROUP BY kind ORDER BY kind', [c.id])).rows.map(r => r.kind + ':' + r.n);
    assert.deepEqual(await kinds(A), ['vpn_delivered:1', 'vpn_refunded:1']);
    assert.deepEqual(await kinds(C), ['vpn_delivered:1', 'vpn_failed:1'], 'rejection + recovered delivery');
    // integrity
    assert.equal((await ledger.verifyAll({})).ok, true, 'wallet ledger consistent');
    assert.match((await db.query('UPDATE vpn_order_events SET kind = $1', ['x']).catch(e => e)).message, /append-only/);
    assert.ok((await db.query("SELECT count(*)::int n FROM audit_logs WHERE action IN ('vpn_order_created','vpn_order_delivered','vpn_order_failed','vpn_order_refunded','vpn_delivery_viewed')")).rows[0].n >= 10);
  } finally { await T.close(); }
  // orders OFF (default): nothing can be bought
  const OFF = await boot(url, { mode: 'off' });
  try {
    assert.equal((await OFF.req('/api/vpn/packages')).body.testOrders, false);
    const email = 'off-' + crypto.randomBytes(3).toString('hex') + '@example.com', pw = crypto.randomBytes(16).toString('hex');
    await OFF.req('/api/auth/register', { fullName: 'Off', email, password: pw, lang: 'en' });
    const mail = (await OFF.db.query("SELECT body FROM mail_outbox WHERE to_email=$1", [email])).rows[0].body; await OFF.req('/api/auth/verify-email', { token: mail.match(/#\/verify\/([A-Za-z0-9_-]{43})/)[1] });
    const l = await OFF.req('/api/auth/unified-login', { identifier: email, password: pw });
    const r = await OFF.req('/api/vpn/orders', { months: 1, expectedPriceToman: 1 }, { Authorization: 'Bearer ' + l.body.token, 'Idempotency-Key': 'off-key-123456' });
    assert.equal(r.status, 403); assert.equal(r.body.error.code, 'VPN_SALES_DISABLED');
  } finally { await OFF.close(); }
});
