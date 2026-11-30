'use strict';
// HTTP layer for the wallet ledger (Stage 3B Part 1, SANDBOX only). Contract: WALLET-API-CONTRACT.md.
//
// Customer API  (Authorization: Bearer <session token> from /api/auth/login; CORS applies; GET/POST only):
//   GET  /api/wallet/me                              wallet + balances + sandbox limits
//   GET  /api/wallet/me/transactions[?limit&before]  ledger rows, newest first
//   GET  /api/wallet/me/transactions/<id>            one ledger row
//   GET  /api/wallet/me/reservations                 active reservations
//   POST /api/wallet/me/sandbox-deposit              add SANDBOX test money (capped)            needs Idempotency-Key
//   POST /api/wallet/me/deposit-intents              start a deposit that stays "pending" until an admin resolves it (sandbox gateway)
// Admin API (same-origin admin cookie + X-Miri-Admin header on POST; never CORS; finance permission required):
//   GET  /api/admin/wallets | /api/admin/wallet | /wallet/transactions | /wallet/integrity
//   POST /api/admin/wallet/{deposit,debit,reserve,release,capture,refund,pending-deposit,pending-confirm,pending-cancel,status,deposit-intents,deposit-intents/resolve,reservations/release-expired}
// Customers can never choose a wallet: it always comes from the session. Customers cannot debit, reserve, release, capture or refund.
const { AppError } = require('../errors');
const M = require('./money');
const S = require('../customers/security');
const { loadLedgerConfig } = require('./config');
const { createRedis } = require('../lib/redis');
const { createLimiter } = require('../customers/limits');
const { createLedgerService } = require('./service');
const { repo: defaultRepo } = require('./repo');

const OWNED = /^\/api\/(wallet\/me(\/|$)|health\/wallet$|admin\/wallets?(\/|$))/;
const TX_PATH = /^\/api\/wallet\/me\/transactions\/([0-9a-fA-F-]{36})$/;

function createLedgerHandler(o = {}) {
  const env = o.env || process.env, logger = o.logger || {}, cfg = o.cfg || loadLedgerConfig(env), accounts = o.accounts, adminAuth = o.adminAuth || null, repo = o.repo || defaultRepo;
  const log = (l, m, x) => { try { if (logger[l]) logger[l](m, x); } catch (_) { /* ignore */ } };
  let service = o.service || null, limiter = o.limiter || null;
  const pepper = () => (accounts && accounts.cfg && accounts.cfg.pepper) || '';
  const owns = p => OWNED.test(p);

  function ready() {
    if (!cfg.enabled) throw new AppError(503, 'WALLET_DISABLED', 'The wallet is switched off on the server.');
    if (!cfg.configured) throw new AppError(503, 'WALLET_NOT_CONFIGURED', 'The wallet is not configured for sandbox mode.');
    const st = accounts && accounts.state ? accounts.state.status : 'disabled';
    if (st === 'disabled') throw new AppError(503, 'ACCOUNTS_NOT_CONFIGURED', 'Customer accounts are not configured on the server yet.');
    if (st !== 'ready') throw new AppError(503, 'WALLET_STARTING', 'The server is getting ready. Please try again in a moment.');
    if (!service) service = createLedgerService({ db: accounts.db, repo, cfg, logger });
    if (!limiter) limiter = createLimiter({ redis: createRedis(env, o.fetchImpl), pepper: pepper(), logger });
    return service;
  }
  // Database errors never leak details to the browser.
  const wrap = async fn => { try { return await fn(); } catch (e) { if (e instanceof AppError) throw e; log('error', 'wallet request failed', { code: e && e.code, message: String(e && e.message || '').slice(0, 160) }); throw new AppError(503, 'WALLET_UNAVAILABLE', 'The wallet is temporarily unavailable. Please try again.'); } };
  const needMethod = (req, m) => { if (req.method !== m) throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Use ' + m + '.'); };
  const bearer = req => { const m = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(String(req.headers.authorization || '')); return m ? m[1] : ''; };
  async function body(req, ctx, allowed) {
    const b = await ctx.readJson(req); if (!b || typeof b !== 'object' || Array.isArray(b)) throw new AppError(400, 'INVALID_JSON', 'Expected a JSON object.');
    return M.only(b, allowed.concat('idempotencyKey'));
  }
  const idemOf = (req, b) => { const h = req.headers['idempotency-key']; return M.idempotencyKey(h !== undefined ? h : b.idempotencyKey); };
  const intParam = (u, k) => { const v = u.searchParams.get(k); if (v === null || v === '') return undefined; if (!/^\d{1,15}$/.test(v)) M.validation({ [k]: 'invalid' }); return Number(v); };
  const send = (ctx, res, r) => { ctx.json(res, 200, r); return true; };

  async function handle(req, res, ctx) {
    const u = new URL(req.url, 'http://x'), p = u.pathname;
    if (!owns(p)) return false;
    if (p === '/api/health/wallet') {
      needMethod(req, 'GET');
      const st = accounts && accounts.state ? accounts.state.status : 'disabled';
      ctx.json(res, 200, { enabled: cfg.enabled, configured: cfg.configured && st !== 'disabled', status: !cfg.enabled ? 'disabled' : (st === 'ready' && cfg.configured ? 'ready' : st), environment: 'sandbox', currency: M.CURRENCY, currencyUnit: M.UNIT, paymentProvider: 'sandbox', realPayments: false, adminMoneyOps: cfg.adminMoneyOps, selfDeposit: cfg.selfDeposit });
      return true;
    }
    if (p.startsWith('/api/admin/')) return admin(req, res, ctx, u, p);
    const svc = ready(), c = { ip: ctx.ip, ipHash: S.hashIp(pepper(), ctx.ip) };
    const auth = await wrap(() => accounts.service.authenticate(bearer(req)));
    const cid = auth.customer.customer_id, actor = { type: 'customer', id: cid };
    const isWrite = req.method === 'POST';
    await wrap(() => limiter.hit(res, isWrite ? 'wallet-w' : 'wallet-r', cid, isWrite ? cfg.customerWritesPerMin : cfg.customerReadsPerMin, 60));
    const txm = TX_PATH.exec(p);
    if (txm) { needMethod(req, 'GET'); return send(ctx, res, await wrap(() => svc.getTransaction(cid, txm[1].toLowerCase(), c))); }
    switch (p) {
      case '/api/wallet/me': {
        needMethod(req, 'GET'); const r = await wrap(() => svc.getWallet(cid, c));
        return send(ctx, res, { ...r, limits: { sandboxSelfDeposit: { enabled: cfg.selfDeposit, maxPerRequestToman: cfg.selfDepositMaxToman, dailyToman: cfg.selfDepositDailyToman }, maxTransactionToman: M.MAX_TX }, notice: 'sandbox: test money only, no real payments' });
      }
      case '/api/wallet/me/transactions': { needMethod(req, 'GET'); return send(ctx, res, await wrap(() => svc.listTransactions(cid, { limit: intParam(u, 'limit'), before: intParam(u, 'before') }, c))); }
      case '/api/wallet/me/reservations': { needMethod(req, 'GET'); return send(ctx, res, await wrap(() => svc.listReservations(cid, { activeOnly: true, limit: intParam(u, 'limit') }, c))); }
      case '/api/wallet/me/sandbox-deposit': {
        needMethod(req, 'POST'); const b = await body(req, ctx, ['amountToman', 'currency']); M.currency(b.currency);
        return send(ctx, res, await wrap(() => svc.selfDeposit({ actor, ctx: c, idemKey: idemOf(req, b), amount: M.amount(b.amountToman) })));
      }
      case '/api/wallet/me/deposit-intents': {
        needMethod(req, 'POST'); const b = await body(req, ctx, ['amountToman', 'currency']); M.currency(b.currency);
        return send(ctx, res, await wrap(() => svc.createDepositIntent({ actor, ctx: c, idemKey: idemOf(req, b), target: { customerId: cid }, amount: M.amount(b.amountToman), provider: 'sandbox' })));
      }
      default: throw new AppError(404, 'NOT_FOUND', 'Unknown API route.');
    }
  }

  // ---------------- admin ----------------
  async function admin(req, res, ctx, u, p) {
    if (!adminAuth || !adminAuth.configured) throw new AppError(503, 'ADMIN_NOT_CONFIGURED', 'Admin login is not configured on the server.');
    const sess = adminAuth.session(req);                                   // 401 NOT_LOGGED_IN
    const allowed = cfg.financeAdmins.length ? cfg.financeAdmins : [adminAuth.user];
    if (!allowed.includes(sess.user)) throw new AppError(403, 'FINANCE_NOT_AUTHORIZED', 'This admin account may not use the wallet admin API.');
    const svc = ready(), c = { ip: ctx.ip, ipHash: S.hashIp(pepper(), ctx.ip) }, actor = { type: 'admin', id: sess.user };
    const route = p.slice('/api/admin/'.length);
    const write = req.method === 'POST';
    if (write) { adminAuth.csrf(req); if (!cfg.adminMoneyOps) throw new AppError(403, 'ADMIN_MONEY_OPS_DISABLED', 'Wallet changes through the admin API are switched off (WALLET_ADMIN_MONEY_OPS=false).'); }
    await wrap(() => limiter.hit(res, 'wallet-admin', sess.user, cfg.adminRequestsPerMin, 60));
    const reason = b => M.text(b.reason, 'reason', { min: 3, max: 200 });
    const ctxA = { ...c };
    if (route === 'wallets') { needMethod(req, 'GET'); return send(ctx, res, await wrap(() => svc.adminListWallets(u.searchParams.get('q'), intParam(u, 'limit')))); }
    if (route === 'wallet') { needMethod(req, 'GET'); return send(ctx, res, await wrap(() => svc.adminGetWallet(M.customerNo(u.searchParams.get('customerNo'))))); }
    if (route === 'wallet/transactions') { needMethod(req, 'GET'); const no = M.customerNo(u.searchParams.get('customerNo')); return send(ctx, res, await wrap(() => svc.adminListTransactions(no, { limit: intParam(u, 'limit'), before: intParam(u, 'before') }))); }
    if (route === 'wallet/integrity') {
      needMethod(req, 'GET'); const no = u.searchParams.get('customerNo');
      if (no) { const n = M.customerNo(no); return send(ctx, res, await wrap(() => svc.verifyWallet(n))); }
      const after = u.searchParams.get('after'); return send(ctx, res, await wrap(() => svc.verifyAll({ limit: intParam(u, 'limit'), afterId: after ? M.uuid(after, 'after') : null })));
    }
    if (!route.startsWith('wallet/')) throw new AppError(404, 'NOT_FOUND', 'Unknown API route.');
    const op = route.slice('wallet/'.length);
    const AMT_REF = ['customerNo', 'amountToman', 'currency', 'reference', 'reason'];
    needMethod(req, 'POST');
    switch (op) {
      case 'deposit': case 'pending-deposit': {
        const b = await body(req, ctx, AMT_REF); M.currency(b.currency);
        const a = { actor, ctx: ctxA, idemKey: idemOf(req, b), target: { customerNo: M.customerNo(b.customerNo) }, amount: M.amount(b.amountToman), reference: M.reference(b.reference), description: reason(b) };
        return send(ctx, res, await wrap(() => (op === 'deposit' ? svc.deposit(a) : svc.depositPending(a))));
      }
      case 'debit': {
        const b = await body(req, ctx, AMT_REF); M.currency(b.currency);
        return send(ctx, res, await wrap(() => svc.debit({ actor, ctx: ctxA, idemKey: idemOf(req, b), target: { customerNo: M.customerNo(b.customerNo) }, amount: M.amount(b.amountToman), reference: M.reference(b.reference, { required: true }), description: reason(b) })));
      }
      case 'reserve': {
        const b = await body(req, ctx, AMT_REF.concat('expiresInSec')); M.currency(b.currency);
        let ttl; if (b.expiresInSec !== undefined) { if (!Number.isInteger(b.expiresInSec) || b.expiresInSec < 60 || b.expiresInSec > 30 * 86400) M.validation({ expiresInSec: 'invalid' }); ttl = b.expiresInSec; }
        return send(ctx, res, await wrap(() => svc.reserve({ actor, ctx: ctxA, idemKey: idemOf(req, b), target: { customerNo: M.customerNo(b.customerNo) }, amount: M.amount(b.amountToman), reference: M.reference(b.reference, { required: true }), expiresInSec: ttl, description: reason(b) })));
      }
      case 'release': case 'capture': {
        const b = await body(req, ctx, ['reservationId', 'amountToman', 'currency', 'reason']); M.currency(b.currency);
        const a = { actor, ctx: ctxA, idemKey: idemOf(req, b), reservationId: M.uuid(b.reservationId, 'reservationId'), amount: b.amountToman === undefined ? null : M.amount(b.amountToman), description: reason(b) };
        return send(ctx, res, await wrap(() => (op === 'release' ? svc.release(a) : svc.capture(a))));
      }
      case 'refund': {
        const b = await body(req, ctx, ['transactionId', 'amountToman', 'currency', 'reason']); M.currency(b.currency);
        return send(ctx, res, await wrap(() => svc.refund({ actor, ctx: ctxA, idemKey: idemOf(req, b), transactionId: M.uuid(b.transactionId, 'transactionId'), amount: b.amountToman === undefined ? null : M.amount(b.amountToman), description: reason(b) })));
      }
      case 'pending-confirm': case 'pending-cancel': {
        const b = await body(req, ctx, ['transactionId', 'reason']);
        const a = { actor, ctx: ctxA, idemKey: idemOf(req, b), transactionId: M.uuid(b.transactionId, 'transactionId'), description: reason(b) };
        return send(ctx, res, await wrap(() => (op === 'pending-confirm' ? svc.confirmPending(a) : svc.cancelPending(a))));
      }
      case 'status': {
        const b = await body(req, ctx, ['customerNo', 'status', 'reason']);
        if (!['active', 'frozen', 'closed'].includes(b.status)) M.validation({ status: 'invalid' });
        return send(ctx, res, await wrap(() => svc.setWalletStatus({ actor, ctx: ctxA, customerNo: M.customerNo(b.customerNo), status: b.status, reason: reason(b) })));
      }
      case 'deposit-intents': {
        const b = await body(req, ctx, ['customerNo', 'amountToman', 'currency', 'provider', 'reason']); M.currency(b.currency); reason(b);
        if (b.provider !== undefined && typeof b.provider !== 'string') M.validation({ provider: 'invalid' });
        return send(ctx, res, await wrap(() => svc.createDepositIntent({ actor, ctx: ctxA, idemKey: idemOf(req, b), target: { customerNo: M.customerNo(b.customerNo) }, amount: M.amount(b.amountToman), provider: b.provider || 'sandbox' })));
      }
      case 'deposit-intents/resolve': {
        const b = await body(req, ctx, ['intentId', 'outcome', 'providerRef', 'reason']);
        if (!['succeeded', 'failed', 'cancelled'].includes(b.outcome)) M.validation({ outcome: 'invalid' });
        const pr = b.providerRef === undefined ? null : M.text(b.providerRef, 'providerRef', { max: 100 });
        return send(ctx, res, await wrap(() => svc.resolveDepositIntent({ actor, ctx: ctxA, idemKey: idemOf(req, b), intentId: M.uuid(b.intentId, 'intentId'), outcome: b.outcome, providerRef: pr, description: reason(b) })));
      }
      case 'reservations/release-expired': {
        await body(req, ctx, ['limit']); return send(ctx, res, await wrap(() => svc.releaseExpired({ limit: 50 })));
      }
      default: throw new AppError(404, 'NOT_FOUND', 'Unknown API route.');
    }
  }
  return { handle, owns, cfg, get service() { return service; } };
}
module.exports = { createLedgerHandler, OWNED };
