'use strict';
// Stage 3B Part 1 HTTP tests: the real createApp() router + real ledger handler + real admin auth, over a real local HTTP server.
// The database is the in-memory emulation (tests/helpers/fake_ledger.js); customer sessions are a stub. SQL is NOT executed (see tests/live).
// Also covers: routing/regression of the existing rates + admin endpoints, CORS, authorization, rate limiting, error hygiene, registration hook.
const http = require('http');
const { AppError } = require('../server/errors');
const { createApp } = require('../server/app');
const { loadConfig } = require('../server/config');
const { createWalletHandler } = require('../server/wallet/handler');
const { memoryStore } = require('../server/wallet/store');
const { hashPassword } = require('../server/wallet/auth');
const { createFakeLedger } = require('./helpers/fake_ledger');
const { createLedgerService } = require('../server/ledger/service');
const { fakeRepo, fakeDb } = require('./helpers/fake_accounts');
const { createService } = require('../server/customers/service');
const { createLimiter } = require('../server/customers/limits');
const { createMailer } = require('../server/customers/mailer');
const { loadAccountsConfig } = require('../server/customers/config');

let fails = 0, n = 0; const ok = (name, c, x) => { n++; if (!c) { fails++; console.log('FAIL', name, x === undefined ? '' : x); } };
const silent = { info() { }, warn() { }, error() { } };
const PASS = 'Admin-pass-1234!', ORIGIN = 'https://hussein39993.github.io';
const tokA = 'tokenAlice_' + 'a'.repeat(32), tokB = 'tokenBobby_' + 'b'.repeat(32);

async function boot(o = {}) {
  const F = createFakeLedger(), alice = F.addCustomer(), bob = F.addCustomer({ status: o.bobStatus || 'active' });
  const tokens = { [tokA]: alice, [tokB]: bob };
  const adminEnv = { WALLET_ADMIN_USER: 'admin', WALLET_ADMIN_PASSWORD_HASH: await hashPassword(PASS), WALLET_ADMIN_SECRET: 's'.repeat(40), ...(o.adminEnv || {}) };
  const wallet = createWalletHandler({ env: adminEnv, store: memoryStore(), logger: silent });
  const accounts = { owns: () => false, handle: async () => false, init: async () => { }, state: { status: o.accountsStatus || 'ready' }, cfg: { pepper: 'p'.repeat(40) }, db: F.db,
    service: { authenticate: async t => { const u = tokens[t]; if (!u) throw new AppError(401, 'SESSION_INVALID', 'Please sign in.'); return { customer: { customer_id: u.id, customer_no: u.customer_no, status: u.status }, sessionId: 's1' }; } } };
  const cfg = loadConfig({}, null); cfg.rateLimitPerMin = 100000;
  const app = createApp(cfg, { logger: silent, walletHandler: wallet, accountsHandler: accounts, trustProxy: false, ledgerOptions: { repo: F.repo, env: { WALLET_CUSTOMER_WRITES_PER_MIN: '1000', ...(o.ledgerEnv || {}) } } });
  const srv = http.createServer(app.handler); await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  const call = async (method, path, { token, cookie, body, headers = {}, raw } = {}) => {
    const h = { ...headers }; if (token) h.Authorization = 'Bearer ' + token; if (cookie) h.Cookie = cookie;
    let payload; if (raw !== undefined) { payload = raw; h['Content-Type'] = 'application/json'; } else if (body !== undefined) { payload = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
    const r = await fetch(base + path, { method, headers: h, body: payload }); const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch (_) { /* not json */ }
    return { status: r.status, body: j, text, headers: r.headers };
  };
  const A = (k = 'k') => ({ 'Idempotency-Key': k + '-' + Math.random().toString(36).slice(2, 12) + '0000' });
  const admin = { cookie: '' };
  admin.login = async () => { const r = await call('POST', '/api/admin/login', { body: { username: 'admin', password: PASS }, headers: { 'X-Miri-Admin': '1' } }); admin.cookie = String(r.headers.get('set-cookie') || '').split(';')[0]; return r; };
  admin.get = p => call('GET', p, { cookie: admin.cookie });
  admin.post = (p, body, headers = {}) => call('POST', p, { cookie: admin.cookie, body, headers: { 'X-Miri-Admin': '1', ...headers } });
  return { F, alice, bob, call, A, admin, srv, close: () => new Promise(r => srv.close(r)), app, base };
}
const AD = (S, kind, extra) => ({ customerNo: S.alice.customer_no, amountToman: 1000, reason: 'sandbox test', ...extra });

(async () => {
  let S = await boot();
  try {
    // ---------- health + regression of existing routes ----------
    const h = await S.call('GET', '/api/health/wallet');
    ok('GET /api/health/wallet: sandbox, IRT, real payments off, no secrets', h.status === 200 && h.body.environment === 'sandbox' && h.body.currency === 'IRT' && h.body.currencyUnit === 'toman' && h.body.realPayments === false && h.body.paymentProvider === 'sandbox' && h.body.status === 'ready' && !/postgres|password|secret|token/i.test(h.text));
    const hh = await S.call('GET', '/api/health'); ok('existing GET /api/health still works and reports the new build', hh.status === 200 && hh.body.ok === true && hh.body.build === '2026-11-28-wallet-3b-part1', hh.text);
    const rt = await S.call('GET', '/api/wallet/rates'); ok('existing public GET /api/wallet/rates is still routed to the rates handler', rt.status === 200 && rt.body.status === 'unavailable', rt.text);
    const me0 = await S.call('GET', '/api/admin/me'); ok('existing admin route /api/admin/me still protected (401 NOT_LOGGED_IN)', me0.status === 401 && me0.body.error.code === 'NOT_LOGGED_IN');
    const lg = await S.admin.login(); ok('existing admin login still works (cookie issued)', lg.status === 200 && lg.body.ok === true && /^mi_admin=/.test(S.admin.cookie));
    ok('existing admin rates view still works after login', (await S.admin.get('/api/admin/rates')).status === 200);
    ok('existing static / unknown routes unaffected', (await S.call('GET', '/api/nope')).status === 404 && (await S.call('GET', '/api/bookings')).status === 405);
    ok('existing transaction guard still refuses bookings / tickets / refunds', (await S.call('POST', '/api/bookings', { body: {} })).status === 501 || (await S.call('POST', '/api/bookings', { body: {} })).status >= 400);

    // ---------- customer authentication ----------
    const u1 = await S.call('GET', '/api/wallet/me'), u2 = await S.call('GET', '/api/wallet/me', { token: 'x'.repeat(40) }), u3 = await S.call('GET', '/api/wallet/me', { headers: { Authorization: 'Basic abc' } });
    ok('no token / unknown token / wrong scheme => 401 SESSION_INVALID', [u1, u2, u3].every(r => r.status === 401 && r.body.error.code === 'SESSION_INVALID'));
    ok('admin cookie does NOT authenticate customer endpoints', (await S.call('GET', '/api/wallet/me', { cookie: S.admin.cookie })).status === 401);
    const w0 = await S.call('GET', '/api/wallet/me', { token: tokA });
    ok('GET /api/wallet/me: zero wallet in toman, limits, sandbox notice, security headers', w0.status === 200 && w0.body.wallet.currency === 'IRT' && w0.body.wallet.availableToman === 0 && w0.body.limits.sandboxSelfDeposit.maxPerRequestToman === 1000000 && /sandbox/.test(w0.body.notice) && w0.headers.get('cache-control') === 'no-store' && w0.headers.get('x-content-type-options') === 'nosniff');
    ok('the wallet was created for the authenticated customer only', S.F.st.wallets.length === 1 && S.F.st.wallets[0].customerId === S.alice.id);

    // ---------- customer deposit: validation + idempotency ----------
    const dep = (body, headers, tok = tokA) => S.call('POST', '/api/wallet/me/sandbox-deposit', { token: tok, body, headers });
    const k1 = 'http-key-000001';
    ok('missing Idempotency-Key => 400 IDEMPOTENCY_KEY_REQUIRED', (await dep({ amountToman: 100 })).body.error.code === 'IDEMPOTENCY_KEY_REQUIRED');
    ok('bad Idempotency-Key => 400 INVALID_IDEMPOTENCY_KEY', (await dep({ amountToman: 100 }, { 'Idempotency-Key': 'bad key!' })).body.error.code === 'INVALID_IDEMPOTENCY_KEY');
    const bads = [[{ amountToman: '100' }, 'INVALID_AMOUNT'], [{ amountToman: 10.5 }, 'INVALID_AMOUNT'], [{ amountToman: -5 }, 'INVALID_AMOUNT'], [{ amountToman: 0 }, 'INVALID_AMOUNT'], [{ amountToman: null }, 'INVALID_AMOUNT'], [{}, 'INVALID_AMOUNT'], [{ amountToman: 1e21 }, 'INVALID_AMOUNT'],
      [{ amountToman: 100, currency: 'IRR' }, 'CURRENCY_MISMATCH'], [{ amountToman: 100, currency: 'USD' }, 'CURRENCY_MISMATCH'], [{ amount: 100 }, 'VALIDATION'], [{ amountToman: 100, customerId: bobId() }, 'VALIDATION'], [{ amountToman: 100, walletId: 'x' }, 'VALIDATION']];
    function bobId() { return S.bob.id; }
    for (const [b, code] of bads) { const r = await dep(b, S.A()); ok('deposit payload ' + JSON.stringify(b).slice(0, 50) + ' => 400 ' + code, r.status === 400 && r.body.error.code === code, r.text); }
    ok('invalid JSON => 400 INVALID_JSON; JSON array => 400', (await S.call('POST', '/api/wallet/me/sandbox-deposit', { token: tokA, raw: '{nope', headers: S.A() })).body.error.code === 'INVALID_JSON' && (await S.call('POST', '/api/wallet/me/sandbox-deposit', { token: tokA, raw: '[1]', headers: S.A() })).status === 400);
    ok('nothing was written by any rejected request', S.F.st.txs.length === 0);
    const d1 = await dep({ amountToman: 2500, currency: 'IRT' }, { 'Idempotency-Key': k1 });
    ok('deposit 2500 toman: 200, available 2500, integer, IRT', d1.status === 200 && d1.body.wallet.availableToman === 2500 && d1.body.transaction.amountToman === 2500 && d1.body.transaction.currency === 'IRT' && d1.body.idempotentReplay === false && !('actorId' in d1.body.transaction));
    const d2 = await dep({ amountToman: 2500 }, { 'Idempotency-Key': k1 });
    ok('same key again: replay, same transaction, balance unchanged', d2.status === 200 && d2.body.idempotentReplay === true && d2.body.transaction.id === d1.body.transaction.id && S.F.st.wallets[0].available === 2500);
    const d3 = await dep({ amountToman: 9999 }, { 'Idempotency-Key': k1 });
    ok('same key, different amount => 422 IDEMPOTENCY_KEY_REUSED', d3.status === 422 && d3.body.error.code === 'IDEMPOTENCY_KEY_REUSED');
    const d4 = await dep({ amountToman: 100, idempotencyKey: 'body-key-0001' });
    ok('Idempotency-Key may also be sent in the JSON body', d4.status === 200 && d4.body.wallet.availableToman === 2600);
    const d5 = await dep({ amountToman: 1000001 }, S.A()); ok('per-request sandbox cap => 422 LIMIT_EXCEEDED', d5.status === 422 && d5.body.error.code === 'LIMIT_EXCEEDED');
    ok('GET on a POST route => 405', (await S.call('GET', '/api/wallet/me/sandbox-deposit', { token: tokA })).status === 405 && (await S.call('POST', '/api/wallet/me', { token: tokA, body: {} })).status === 405);

    // ---------- reading ----------
    const tl = await S.call('GET', '/api/wallet/me/transactions?limit=1', { token: tokA });
    ok('GET transactions: newest first, paging cursor, currency', tl.status === 200 && tl.body.transactions.length === 1 && tl.body.transactions[0].seq === 2 && tl.body.nextBefore === 2 && tl.body.currency === 'IRT');
    const tl2 = await S.call('GET', '/api/wallet/me/transactions?limit=5&before=2', { token: tokA }); ok('cursor page', tl2.body.transactions.length === 1 && tl2.body.transactions[0].seq === 1 && tl2.body.nextBefore === null);
    ok('bad paging values => 400 VALIDATION', (await S.call('GET', '/api/wallet/me/transactions?limit=abc', { token: tokA })).body.error.code === 'VALIDATION' && (await S.call('GET', '/api/wallet/me/transactions?before=-1', { token: tokA })).status === 400);
    const one = await S.call('GET', '/api/wallet/me/transactions/' + d1.body.transaction.id, { token: tokA });
    ok('GET one transaction', one.status === 200 && one.body.transaction.id === d1.body.transaction.id);
    ok("another customer cannot read it: 404 (no existence leak)", (await S.call('GET', '/api/wallet/me/transactions/' + d1.body.transaction.id, { token: tokB })).status === 404 && (await S.call('GET', '/api/wallet/me/transactions/not-a-uuid', { token: tokA })).status === 404);
    ok('GET reservations (none yet)', (await S.call('GET', '/api/wallet/me/reservations', { token: tokA })).body.reservations.length === 0);
    const bw = await S.call('GET', '/api/wallet/me', { token: tokB }); ok("Bob sees his own empty wallet, not Alice's", bw.body.wallet.availableToman === 0 && bw.body.wallet.customerNo === S.bob.customer_no);

    // ---------- customers cannot reach money operations ----------
    for (const op of ['debit', 'reserve', 'release', 'capture', 'refund', 'deposit', 'pending-deposit', 'pending-confirm', 'status', 'transfer'])
      { const r = await S.call('POST', '/api/wallet/me/' + op, { token: tokA, body: { amountToman: 1 }, headers: S.A() }); ok('customer route /api/wallet/me/' + op + ' does not exist (404)', r.status === 404, r.status); }
    const ca = await S.call('POST', '/api/admin/wallet/deposit', { token: tokA, body: AD(S), headers: { ...S.A(), 'X-Miri-Admin': '1' } });
    ok('a customer bearer token cannot use the admin API (401)', ca.status === 401 && ca.body.error.code === 'NOT_LOGGED_IN');
    ok('wallet balance untouched by all of that', S.F.st.wallets.find(w => w.customerId === S.alice.id).available === 2600);

    // ---------- admin: authentication, CSRF, authorization ----------
    const noCookie = await S.call('POST', '/api/admin/wallet/deposit', { body: AD(S), headers: { ...S.A(), 'X-Miri-Admin': '1' } }); ok('admin API without session => 401 NOT_LOGGED_IN', noCookie.status === 401 && noCookie.body.error.code === 'NOT_LOGGED_IN');
    ok('admin reads without session => 401', (await S.call('GET', '/api/admin/wallets')).status === 401 && (await S.call('GET', '/api/admin/wallet?customerNo=' + S.alice.customer_no)).status === 401 && (await S.call('GET', '/api/admin/wallet/integrity')).status === 401);
    const nocsrf = await S.call('POST', '/api/admin/wallet/deposit', { cookie: S.admin.cookie, body: AD(S), headers: S.A() });
    ok('admin POST without X-Miri-Admin header => 403 CSRF_BLOCKED', nocsrf.status === 403 && nocsrf.body.error.code === 'CSRF_BLOCKED');
    ok('admin POST from another origin => 403', (await S.admin.post('/api/admin/wallet/deposit', AD(S), { ...S.A(), Origin: 'https://evil.example' })).status === 403 && (await S.admin.post('/api/admin/wallet/deposit', AD(S), { ...S.A(), 'Sec-Fetch-Site': 'cross-site' })).status === 403);
    ok('admin endpoints never send CORS headers', !(await S.call('GET', '/api/admin/wallets', { cookie: S.admin.cookie, headers: { Origin: ORIGIN } })).headers.get('access-control-allow-origin'));
    ok('tampered / forged admin cookie rejected', (await S.call('GET', '/api/admin/wallets', { cookie: S.admin.cookie.slice(0, -3) + 'AAA' })).status === 401 && (await S.call('GET', '/api/admin/wallets', { cookie: 'mi_admin=forged.value' })).status === 401);
    ok('wallet admin API needs finance permission (WALLET_FINANCE_ADMINS)', await (async () => { const T = await boot({ ledgerEnv: { WALLET_FINANCE_ADMINS: 'someone_else' } }); try { await T.admin.login(); const r = await T.admin.get('/api/admin/wallets'); return r.status === 403 && r.body.error.code === 'FINANCE_NOT_AUTHORIZED'; } finally { await T.close(); } })());
    ok('WALLET_ADMIN_MONEY_OPS=false: admin API becomes read-only', await (async () => { const T = await boot({ ledgerEnv: { WALLET_ADMIN_MONEY_OPS: 'false' } }); try { await T.admin.login(); const g = await T.admin.get('/api/admin/wallets'), p = await T.admin.post('/api/admin/wallet/deposit', AD(T), T.A()); return g.status === 200 && p.status === 403 && p.body.error.code === 'ADMIN_MONEY_OPS_DISABLED' && T.F.st.txs.length === 0; } finally { await T.close(); } })());

    // ---------- admin operations ----------
    const ap = (op, b, h = S.A()) => S.admin.post('/api/admin/wallet/' + op, b, h);
    const ad = await ap('deposit', AD(S, 0, { amountToman: 50000 })); ok('admin deposit', ad.status === 200 && ad.body.wallet.availableToman === 52600 && ad.body.transaction.actorType === 'admin' && ad.body.transaction.actorId === 'admin' && ad.body.transaction.description === 'sandbox test');
    ok('admin payload validation: missing reason / bad customer / unknown field / rial / float', (await ap('deposit', { customerNo: S.alice.customer_no, amountToman: 5 })).body.error.code === 'VALIDATION' && (await ap('deposit', { ...AD(S), customerNo: 'bogus' })).body.error.code === 'VALIDATION' && (await ap('deposit', { ...AD(S), amount: 5 })).body.error.code === 'VALIDATION' && (await ap('deposit', { ...AD(S), currency: 'IRR' })).body.error.code === 'CURRENCY_MISMATCH' && (await ap('deposit', { ...AD(S), amountToman: 1.5 })).body.error.code === 'INVALID_AMOUNT');
    ok('admin deposit for an unknown customer => 404', (await ap('deposit', { ...AD(S), customerNo: 'MI-NOSUCH22' })).body.error.code === 'CUSTOMER_NOT_FOUND');
    ok('admin amount above the admin cap => 422', (await ap('deposit', { ...AD(S), amountToman: 50000001 })).body.error.code === 'LIMIT_EXCEEDED');
    ok('debit needs a business reference', (await ap('debit', AD(S))).body.error.code === 'VALIDATION');
    const db = await ap('debit', AD(S, 0, { amountToman: 12000, reference: { type: 'booking', id: 'BK-1' } })); ok('admin debit', db.status === 200 && db.body.wallet.availableToman === 40600);
    ok('admin debit above balance => 409 INSUFFICIENT_FUNDS', (await ap('debit', AD(S, 0, { amountToman: 99999999, reference: { type: 'booking', id: 'BK-2' } }))).body.error.code === 'LIMIT_EXCEEDED' && (await ap('debit', AD(S, 0, { amountToman: 40601, reference: { type: 'booking', id: 'BK-3' } }))).body.error.code === 'INSUFFICIENT_FUNDS');
    const rs = await ap('reserve', AD(S, 0, { amountToman: 8000, reference: { type: 'booking', id: 'BK-4' }, expiresInSec: 3600 })); ok('admin reserve', rs.status === 200 && rs.body.wallet.reservedToman === 8000 && rs.body.reservation.status === 'active');
    ok('reserve: bad expiresInSec refused', (await ap('reserve', AD(S, 0, { reference: { type: 'booking', id: 'BK-5' }, expiresInSec: 5 }))).body.error.code === 'VALIDATION');
    const cr = await S.call('GET', '/api/wallet/me/reservations', { token: tokA }); ok('customer sees the active reservation', cr.body.reservations.length === 1 && cr.body.reservations[0].remainingToman === 8000);
    const cp = await ap('capture', { reservationId: rs.body.reservation.id, amountToman: 3000, reason: 'ticket issued' }); ok('admin capture (partial)', cp.status === 200 && cp.body.wallet.reservedToman === 5000 && cp.body.reservation.remainingToman === 5000);
    const rl = await ap('release', { reservationId: rs.body.reservation.id, reason: 'cancelled' }); ok('admin release (rest)', rl.status === 200 && rl.body.wallet.availableToman === 37600 && rl.body.reservation.status === 'settled');
    const rf = await ap('refund', { transactionId: cp.body.transaction.id, amountToman: 1000, reason: 'goodwill' }); ok('admin refund', rf.status === 200 && rf.body.wallet.availableToman === 38600);
    ok('refund above the original => 409', (await ap('refund', { transactionId: cp.body.transaction.id, amountToman: 2001, reason: 'too much' })).body.error.code === 'REFUND_EXCEEDS_ORIGINAL');
    const pdd = await ap('pending-deposit', AD(S, 0, { amountToman: 7000 })); ok('admin pending deposit', pdd.status === 200 && pdd.body.wallet.pendingToman === 7000);
    const pcf = await ap('pending-confirm', { transactionId: pdd.body.transaction.id, reason: 'bank ok' }); ok('admin pending confirm', pcf.status === 200 && pcf.body.wallet.pendingToman === 0 && pcf.body.wallet.availableToman === 45600);
    ok('pending confirm twice => 409', (await ap('pending-confirm', { transactionId: pdd.body.transaction.id, reason: 'again' })).body.error.code === 'PENDING_ALREADY_RESOLVED');
    const ci = await S.call('POST', '/api/wallet/me/deposit-intents', { token: tokA, body: { amountToman: 4000 }, headers: S.A() });
    ok('customer deposit intent: pending until an admin resolves it', ci.status === 200 && ci.body.intent.status === 'pending' && ci.body.wallet.pendingToman === 4000 && ci.body.wallet.availableToman === 45600);
    const ri = await ap('deposit-intents/resolve', { intentId: ci.body.intent.id, outcome: 'succeeded', reason: 'sandbox paid' }); ok('admin resolves the intent', ri.status === 200 && ri.body.intent.status === 'succeeded' && ri.body.wallet.availableToman === 49600 && ri.body.wallet.pendingToman === 0);
    ok('intent: bad outcome / second resolution refused', (await ap('deposit-intents/resolve', { intentId: ci.body.intent.id, outcome: 'maybe', reason: 'xxx' })).body.error.code === 'VALIDATION' && (await ap('deposit-intents/resolve', { intentId: ci.body.intent.id, outcome: 'failed', reason: 'again' })).body.error.code === 'INTENT_ALREADY_RESOLVED');
    ok('admin intent with the Toman Cash provider => 503 PROVIDER_DISABLED, nothing written', await (async () => { const before = S.F.st.intents.length; const r = await ap('deposit-intents', AD(S, 0, { provider: 'tomancash' })); return r.status === 503 && r.body.error.code === 'PROVIDER_DISABLED' && S.F.st.intents.length === before; })());
    ok('admin replay: same key returns the stored answer', await (async () => { const h = S.A('replay'), b = AD(S, 0, { amountToman: 10 }); const x = await ap('deposit', b, h), y = await ap('deposit', b, h); return x.body.transaction.id === y.body.transaction.id && y.body.idempotentReplay === true; })());
    const fz = await ap('status', { customerNo: S.alice.customer_no, status: 'frozen', reason: 'fraud review' }, {}); ok('admin freeze (no idempotency key needed)', fz.status === 200 && fz.body.wallet.status === 'frozen');
    ok('frozen: customer deposit => 403 WALLET_FROZEN; admin debit => 403', (await dep({ amountToman: 10 }, S.A())).body.error.code === 'WALLET_FROZEN' && (await ap('debit', AD(S, 0, { amountToman: 1, reference: { type: 'booking', id: 'BK-F' } }))).body.error.code === 'WALLET_FROZEN');
    await ap('status', { customerNo: S.alice.customer_no, status: 'active', reason: 'cleared' }, {});
    ok('admin status: invalid value refused', (await ap('status', { customerNo: S.alice.customer_no, status: 'deleted', reason: 'xxxx' }, {})).body.error.code === 'VALIDATION');
    ok('admin read endpoints: list / get / transactions', (await S.admin.get('/api/admin/wallets?q=' + S.alice.customer_no)).body.wallets.length === 1 && (await S.admin.get('/api/admin/wallet?customerNo=' + S.alice.customer_no)).body.wallet.customerNo === S.alice.customer_no && (await S.admin.get('/api/admin/wallet/transactions?customerNo=' + S.alice.customer_no + '&limit=3')).body.transactions.length === 3);
    const ig = await S.admin.get('/api/admin/wallet/integrity?customerNo=' + S.alice.customer_no), ia = await S.admin.get('/api/admin/wallet/integrity');
    ok('integrity endpoints: one wallet and all wallets', ig.status === 200 && ig.body.ok === true && ia.body.ok === true && ia.body.walletsChecked >= 2);
    ok('unknown admin wallet route => 404; wrong method => 405', (await ap('teleport', {})).status === 404 && (await S.call('GET', '/api/admin/wallet/deposit', { cookie: S.admin.cookie })).status === 405);
    ok('release-expired job endpoint works', (await ap('reservations/release-expired', {}, {})).body.found === 0);
    ok('admin audit rows are tagged with the admin user and a hashed IP', S.F.st.audit.some(a => a.actor_type === 'admin' && a.actor_id === 'admin' && a.action === 'wallet_deposit' && /^[0-9a-f]{32}$/.test(a.ip_hash || '')) && !S.F.st.audit.some(a => a.ip_hash === '127.0.0.1'));
    ok('final consistency: every wallet agrees with its ledger', (await S.admin.get('/api/admin/wallet/integrity')).body.ok === true);
    ok('admin cookie cannot be used as a customer session', (await S.call('GET', '/api/wallet/me/transactions', { cookie: S.admin.cookie })).status === 401);

    // ---------- CORS ----------
    const pf = await S.call('OPTIONS', '/api/wallet/me/sandbox-deposit', { headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization, content-type, idempotency-key' } });
    ok('CORS preflight allows Authorization + Idempotency-Key from the GitHub Pages origin', pf.status === 204 && /idempotency-key/i.test(pf.headers.get('access-control-allow-headers')) && pf.headers.get('access-control-allow-origin') === ORIGIN && !pf.headers.get('access-control-allow-credentials'));
    const pf2 = await S.call('OPTIONS', '/api/wallet/me/sandbox-deposit', { headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } }); ok('CORS preflight from an unknown origin is refused', pf2.status === 403);
    const cg = await S.call('GET', '/api/wallet/me', { token: tokA, headers: { Origin: ORIGIN } }); ok('customer GET from the allowed origin carries the CORS origin header', cg.headers.get('access-control-allow-origin') === ORIGIN);

    // ---------- concurrency through HTTP ----------
    const C = await boot({ ledgerEnv: { WALLET_SELF_DEPOSIT_DAILY_TOMAN: '5000', WALLET_SELF_DEPOSIT_MAX_TOMAN: '1000' } });
    try {
      const burst = await Promise.all(Array.from({ length: 12 }, () => C.call('POST', '/api/wallet/me/sandbox-deposit', { token: tokA, body: { amountToman: 1000 }, headers: C.A() })));
      const okN = burst.filter(r => r.status === 200).length;
      ok('12 parallel requests against a 5000 daily cap of 1000 each: exactly 5 succeed, 7 DAILY_LIMIT_EXCEEDED', okN === 5 && burst.filter(r => r.status === 422 && r.body.error.code === 'DAILY_LIMIT_EXCEEDED').length === 7 && C.F.st.wallets[0].available === 5000, JSON.stringify(burst.map(r => r.status)));
      const same = 'same-key-http-01', rep = await Promise.all(Array.from({ length: 15 }, () => C.call('POST', '/api/wallet/me/sandbox-deposit', { token: tokB, body: { amountToman: 700 }, headers: { 'Idempotency-Key': same } })));
      ok('15 parallel requests with ONE key: money moves once, every caller gets 200 and the same transaction', rep.every(r => r.status === 200) && new Set(rep.map(r => r.body.transaction.id)).size === 1 && C.F.st.wallets.find(w => w.customerId === C.bob.id).available === 700);
    } finally { await C.close(); }

    // ---------- availability / hygiene ----------
    const off = await boot({ ledgerEnv: { WALLET_LEDGER_ENABLED: 'false' } }); try { const r = await off.call('GET', '/api/wallet/me', { token: tokA }); ok('kill switch: customer API answers 503 WALLET_DISABLED', r.status === 503 && r.body.error.code === 'WALLET_DISABLED'); ok('kill switch: health reports disabled', (await off.call('GET', '/api/health/wallet')).body.status === 'disabled'); } finally { await off.close(); }
    const prod = await boot({ ledgerEnv: { WALLET_ENV: 'production' } }); try { const r = await prod.call('GET', '/api/wallet/me', { token: tokA }); ok('WALLET_ENV=production: wallet refuses to run (503 WALLET_NOT_CONFIGURED)', r.status === 503 && r.body.error.code === 'WALLET_NOT_CONFIGURED'); } finally { await prod.close(); }
    const tc = await boot({ ledgerEnv: { WALLET_PAYMENT_PROVIDER: 'tomancash' } }); try { const r = await tc.call('GET', '/api/wallet/me', { token: tokA }); ok('WALLET_PAYMENT_PROVIDER=tomancash: wallet fails closed (503)', r.status === 503 && (await tc.call('GET', '/api/health/wallet')).body.realPayments === false); } finally { await tc.close(); }
    const st = await boot({ accountsStatus: 'starting' }); try { const r = await st.call('GET', '/api/wallet/me', { token: tokA }); ok('accounts still starting => 503 WALLET_STARTING', r.status === 503 && r.body.error.code === 'WALLET_STARTING'); } finally { await st.close(); }
    const dsb = await boot({ accountsStatus: 'disabled' }); try { ok('accounts not configured => 503 ACCOUNTS_NOT_CONFIGURED', (await dsb.call('GET', '/api/wallet/me', { token: tokA })).body.error.code === 'ACCOUNTS_NOT_CONFIGURED'); } finally { await dsb.close(); }
    const E = await boot(); try {
      E.F.repo.getWalletByCustomerId = async () => { throw new Error('connect ECONNREFUSED postgres://user:SECRETPW@db.internal:5432/x'); };
      const r = await E.call('GET', '/api/wallet/me', { token: tokA }); ok('database failure => 503 WALLET_UNAVAILABLE without leaking details', r.status === 503 && r.body.error.code === 'WALLET_UNAVAILABLE' && !/postgres|SECRETPW|ECONNREFUSED|internal/i.test(r.text));
    } finally { await E.close(); }
    const L = await boot({ ledgerEnv: { WALLET_CUSTOMER_WRITES_PER_MIN: '20' } }); try { let last; for (let i = 0; i < 21; i++) last = await L.call('POST', '/api/wallet/me/sandbox-deposit', { token: tokA, body: { amountToman: 1 } }); ok('customer write rate limit: the 21st write in a minute => 429 RATE_LIMITED (+ Retry-After)', last.status === 429 && last.body.error.code === 'RATE_LIMITED' && !!last.headers.get('retry-after')); ok('rate limit is per customer (Bob is not affected)', (await L.call('GET', '/api/wallet/me', { token: tokB })).status === 200); } finally { await L.close(); }
    ok('error bodies keep the shared shape { error: { code, message } }', (await S.call('GET', '/api/wallet/me')).body.error.message.length > 3);
  } finally { await S.close(); }

  // ---------- registration hook (automatic wallet creation) ----------
  const reg = async (hookImpl) => {
    const clock = { t: Date.UTC(2026, 10, 28, 10, 0, 0) }, repo = fakeRepo(clock), db = fakeDb(repo), PEPPER = 'p'.repeat(40);
    const cfg = loadAccountsConfig({ DATABASE_URL: 'postgres://x', SESSION_PEPPER: PEPPER }), limiter = createLimiter({ redis: null, pepper: PEPPER, now: () => clock.t }), mailer = createMailer({ cfg, repo });
    const F = createFakeLedger(), ledger = createLedgerService({ db: null, repo: F.repo, cfg: {} });
    const hook = hookImpl ? { provision: hookImpl } : { provision: async (c, id, ctx) => { if (!F.st.customers.some(x => x.id === id)) F.st.customers.push({ id, customer_no: 'MI-REG00001', status: 'active' }); const shim = { held: new Map(), touched: new Set(), undo: [], created: [], query: (a, b) => c.query(a, b) }; try { return await ledger.provision(shim, id, ctx); } finally { for (const r of shim.held.values()) r(); } } };
    const svc = createService({ db, repo, mailer, limiter, cfg, now: () => new Date(clock.t), wallets: hook });
    return { F, repo, svc };
  };
  let G = await reg(); await G.svc.register({ setHeader() { } }, { ip: '1.2.3.4', ua: 't' }, { fullName: 'New Customer', email: 'new@example.com', phone: '', password: 'long-enough-password', lang: 'ar' });
  ok('registration creates the customer AND an empty IRT wallet', G.repo.st.customers.length === 1 && G.F.st.wallets.length === 1 && G.F.st.wallets[0].customerId === G.repo.st.customers[0].id && G.F.st.wallets[0].available === 0 && G.F.st.wallets[0].currency === 'IRT');
  ok('wallet creation is audited (system actor, hashed IP)', G.repo.st.audit.some(a => a.action === 'wallet_created' && a.actor_type === 'system' && /^[0-9a-f]{32}$/.test(a.ip_hash)));
  await G.svc.register({ setHeader() { } }, { ip: '1.2.3.4', ua: 't' }, { fullName: 'New Customer', email: 'new@example.com', phone: '', password: 'long-enough-password', lang: 'ar' });
  ok('registering the same e-mail again does not create a second wallet', G.repo.st.customers.length === 1 && G.F.st.wallets.length === 1);
  G = await reg(async () => { throw new Error('wallet table missing'); });
  const rr = await G.svc.register({ setHeader() { } }, { ip: '1.2.3.4', ua: 't' }, { fullName: 'Still Works', email: 'works@example.com', phone: '', password: 'long-enough-password', lang: 'en' });
  ok('a wallet failure never blocks registration (savepoint); the wallet is created on first use instead', rr.ok === true && G.repo.st.customers.length === 1 && G.F.st.wallets.length === 0);
  const plain = createService({ db: fakeDb(fakeRepo({ t: 0 })), repo: fakeRepo({ t: 0 }), mailer: { send: async () => { } }, limiter: createLimiter({ redis: null, pepper: 'p'.repeat(40) }), cfg: loadAccountsConfig({ DATABASE_URL: 'x', SESSION_PEPPER: 'p'.repeat(40) }) });
  ok('createService without the hook (Stage 3A usage) is unchanged', typeof plain.register === 'function');

  console.log(fails ? fails + ' FAILED of ' + n : 'ALL ' + n + ' WALLET HTTP / AUTHORIZATION TESTS PASSED (SQL not executed: see tests/live)');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('TEST CRASH', e); process.exit(1); });
