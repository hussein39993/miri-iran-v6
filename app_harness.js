'use strict';
// Harness for the Stage 3B Part 2 browser tests.
//
//   * The backend is the REAL code: server/app.js router + server/ledger/handler.js + service.js + real admin login and CSRF rules.
//     Only the database is replaced by the in-memory emulation tests/helpers/fake_ledger.js (SQL is NOT executed: see tests/live).
//   * The front end is the REAL index.html / js/*.js / wallet.css from this repository.
//   * Deployment is emulated like production: the page is served as https://hussein39993.github.io/miri-iran-v6/ (GitHub Pages) and
//     every request to https://miri-iran-v6.onrender.com is forwarded to the local backend with the real browser Origin header, so
//     CORS, the page CSP (connect-src), bearer tokens and preflight requests are exercised for real. The admin page is same-origin.
//   * Fault injection (network drop AFTER the server processed a request, 503, slow answers) is done in the forwarding layer.
const http = require('http'), fs = require('fs'), path = require('path');
const { AppError } = require('../../server/errors');
const { createApp } = require('../../server/app');
const { loadConfig } = require('../../server/config');
const { createWalletHandler } = require('../../server/wallet/handler');
const { memoryStore } = require('../../server/wallet/store');
const { hashPassword } = require('../../server/wallet/auth');
const { createFakeLedger } = require('./fake_ledger');

const ROOT = path.resolve(__dirname, '..', '..');
const PAGES_ORIGIN = 'https://hussein39993.github.io', PAGES_URL = PAGES_ORIGIN + '/miri-iran-v6/', RENDER_ORIGIN = 'https://miri-iran-v6.onrender.com';
const ADMIN_USER = 'admin', ADMIN_PASS = 'Admin-pass-1234!';
const silent = { info() { }, warn() { }, error() { } };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

async function boot(o = {}) {
  const F = createFakeLedger();
  const alice = F.addCustomer({ status: o.aliceStatus || 'active' }), bob = F.addCustomer();
  const tokA = 'tokenAlice_' + 'a'.repeat(32), tokB = 'tokenBobby_' + 'b'.repeat(32), tokens = { [tokA]: alice, [tokB]: bob };
  const adminEnv = { WALLET_ADMIN_USER: ADMIN_USER, WALLET_ADMIN_PASSWORD_HASH: await hashPassword(ADMIN_PASS), WALLET_ADMIN_SECRET: 's'.repeat(40), ...(o.adminEnv || {}) };
  const wallet = createWalletHandler({ env: adminEnv, store: memoryStore(), logger: silent });
  const accounts = { owns: () => false, handle: async () => false, init: async () => { }, state: { status: 'ready' }, cfg: { pepper: 'p'.repeat(40) }, db: F.db,
    service: { authenticate: async t => { const u = tokens[t]; if (!u) throw new AppError(401, 'SESSION_INVALID', 'Please sign in.'); return { customer: { customer_id: u.id, customer_no: u.customer_no, status: u.status }, sessionId: 's1' }; } } };
  const cfg = loadConfig({}, null); cfg.rateLimitPerMin = 100000;
  const app = createApp(cfg, { logger: silent, walletHandler: wallet, accountsHandler: accounts, trustProxy: false,
    ledgerOptions: { repo: F.repo, env: { WALLET_CUSTOMER_WRITES_PER_MIN: '1000', ...(o.ledgerEnv || {}) } } });
  const srv = http.createServer(app.handler); await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  return { F, alice, bob, tokA, tokB, srv, base, app, close: () => new Promise(r => srv.close(r)) };
}

// Fault plan for the forwarding layer. Each rule: { match: RegExp on "METHOD path", mode, times }
//   mode 'drop-after'  : the backend PROCESSES the request, then the browser gets a network error (the classic "did my money move?" case)
//   mode 'drop-before' : the request never reaches the backend; the browser gets a network error
//   mode '503'         : answers 503 WALLET_UNAVAILABLE without calling the backend
//   mode 'busy'        : answers 503 WALLET_BUSY without calling the backend
//   mode 'rate'        : answers 429 RATE_LIMITED
//   mode 'delay'       : waits `ms` before forwarding
function makeFaults() {
  const rules = [], log = [];
  return { rules, log, add(match, mode, times = 1, extra = {}) { rules.push({ match, mode, times, ...extra }); }, clear() { rules.length = 0; },
    take(key) { const r = rules.find(x => x.times > 0 && x.match.test(key)); if (r) { r.times--; log.push(r.mode + ' ' + key); } return r; } };
}

// Wires the Playwright context so that the browser believes it is on GitHub Pages talking to Render.
async function emulateDeployment(context, S, faults) {
  const forward = async (route, req) => {
    const u = new URL(req.url()), key = req.method() + ' ' + u.pathname, f = faults && faults.take(key);
    if (f && f.mode === 'drop-before') return route.abort('failed');
    if (f && f.mode === '503') return route.fulfill({ status: 503, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': PAGES_ORIGIN }, body: JSON.stringify({ error: { code: 'WALLET_UNAVAILABLE', message: 'x' } }) });
    if (f && f.mode === 'busy') return route.fulfill({ status: 503, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': PAGES_ORIGIN }, body: JSON.stringify({ error: { code: 'WALLET_BUSY', message: 'x' } }) });
    if (f && f.mode === 'rate') return route.fulfill({ status: 429, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': PAGES_ORIGIN, 'Retry-After': '1' }, body: JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'x' } }) });
    if (f && f.mode === 'delay') await new Promise(r => setTimeout(r, f.ms || 500));
    let resp; try { resp = await route.fetch({ url: S.base + u.pathname + u.search }); } catch (_) { return route.abort('failed').catch(() => { }); } // server already stopped (late request of a closed page)
    if (f && f.mode === 'drop-after') return route.abort('failed'); // the server already did the work
    return route.fulfill({ response: resp }).catch(() => { });
  };
  await context.route(RENDER_ORIGIN + '/**', forward);
  // GitHub Pages: files of the repository under /miri-iran-v6/
  await context.route(PAGES_ORIGIN + '/**', async route => {
    const u = new URL(route.request().url());
    let rel = u.pathname.replace(/^\/miri-iran-v6\/?/, '/'); if (rel === '/' || rel === '') rel = '/index.html';
    const f = path.join(ROOT, rel);
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ status: 200, contentType: MIME[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) });
  });
}

module.exports = { boot, makeFaults, emulateDeployment, PAGES_URL, PAGES_ORIGIN, RENDER_ORIGIN, ADMIN_USER, ADMIN_PASS, ROOT };
