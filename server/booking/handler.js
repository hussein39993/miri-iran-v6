'use strict';
// HTTP layer for flight bookings (Stage 3C milestone 2, SANDBOX). OFF unless BOOKINGS_ENABLED=true (then the old "not implemented" stubs stay in charge).
//   POST /api/bookings/quote            { offerId, passengerCount }                       price, fee, refund policy, balance check (no money moves)
//   POST /api/bookings                  { offerId, expectedFareToman, refundPolicy, acceptedRefundPolicy:true, passengers[] }   needs Idempotency-Key
//   GET  /api/bookings                  my bookings
//   GET  /api/bookings/<BK-XXXXXXXX>    one of MY bookings (anything else is 404)
//   POST /api/bookings/<BK-XXXXXXXX>/cancel   { passengerIds[] }                           needs Idempotency-Key
// Customer session (Bearer token) required for every route; the customer id always comes from the session, never from the request.
const { AppError } = require('../errors');
const S = require('../customers/security');
const M = require('../ledger/money');
const V = require('./validate');
const { loadBookingConfig } = require('./config');
const { loadLedgerConfig } = require('../ledger/config');
const { repo: ledgerRepo } = require('../ledger/repo');
const { createLimiter } = require('../customers/limits');
const { createRedis } = require('../lib/redis');
const { createBookingService } = require('./service');
const { store } = require('./store');
const { createFlightProvider } = require('../providers/registry');   // R6.7: provider chosen by BOOKING_MODE (mock | assisted | snapptrip_sandbox)
const OWNED = /^\/api\/bookings(\/|$)/, NO = /^\/api\/bookings\/(BK-[A-Z2-9]{8})(\/cancel|\/ticket)?$/;

function createBookingHandler(o = {}) {
  const env = o.env || process.env, logger = o.logger || {}, cfg = o.cfg || loadBookingConfig(env), accounts = o.accounts, lcfg = o.ledgerCfg || loadLedgerConfig(env);
  const log = (l, m, x) => { try { if (logger[l]) logger[l](m, x); } catch (_) { /* ignore */ } };
  let service = o.service || null, limiter = o.limiter || null;
  const pepper = () => (accounts && accounts.cfg && accounts.cfg.pepper) || '';
  const owns = p => cfg.enabled && OWNED.test(p);
  let prov = o.provider || null; const provider = () => prov || (prov = createFlightProvider(cfg, { env, send: o.providerSend }));
  function ready() {
    if (!cfg.configured) throw new AppError(503, 'BOOKINGS_NOT_CONFIGURED', 'Bookings are not configured on the server: ' + cfg.problems.join('; '));
    if (!lcfg.enabled || !lcfg.configured) throw new AppError(503, 'WALLET_NOT_CONFIGURED', 'The wallet is not configured for sandbox mode.');
    const st = accounts && accounts.state ? accounts.state.status : 'disabled';
    if (st === 'disabled') throw new AppError(503, 'ACCOUNTS_NOT_CONFIGURED', 'Customer accounts are not configured on the server yet.');
    if (st !== 'ready') throw new AppError(503, 'BOOKINGS_STARTING', 'The server is getting ready. Please try again in a moment.');
    if (!service) service = createBookingService({ db: accounts.db, store, ledgerRepo, ledgerCfg: lcfg, provider: provider(), cfg, logger, settings: o.settings || null });
    if (!limiter) limiter = createLimiter({ redis: createRedis(env, o.fetchImpl), pepper: pepper(), logger });
    return service;
  }
  const wrap = async fn => { try { return await fn(); } catch (e) { if (e instanceof AppError) throw e; log('error', 'booking request failed', { code: e && e.code, message: String((e && e.message) || '').slice(0, 160) }); throw new AppError(503, 'BOOKINGS_UNAVAILABLE', 'Bookings are temporarily unavailable. Nothing was charged unless your booking is listed. Please retry with the same Idempotency-Key.'); } };
  const bearer = req => { const m = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(String(req.headers.authorization || '')); return m ? m[1] : ''; };
  const need = (req, m) => { if (req.method !== m) throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Use ' + m + '.'); };
  async function body(req, ctx) { const b = await ctx.readJson(req); if (!b || typeof b !== 'object' || Array.isArray(b)) throw new AppError(400, 'INVALID_JSON', 'Expected a JSON object.'); return b; }
  const idemOf = (req, b) => { const h = req.headers['idempotency-key']; return M.idempotencyKey(h !== undefined ? h : b.idempotencyKey); };
  async function handle(req, res, ctx) {
    const u = new URL(req.url, 'http://x'), p = u.pathname; if (!owns(p)) return false;
    const svc = ready(), c = { ip: ctx.ip, ipHash: S.hashIp(pepper(), ctx.ip) };
    const auth = await wrap(() => accounts.service.authenticate(bearer(req))), cid = auth.customer.customer_id, write = req.method === 'POST' && p !== '/api/bookings/search';   // search is a read (its own provider quota applies)
    await wrap(() => limiter.hit(res, write ? 'booking-w' : 'booking-r', cid, write ? cfg.writesPerMin : cfg.readsPerMin, 60));
    const send = (code, r) => { ctx.json(res, code, r); return true; };
    if (p === '/api/bookings/search') {   // R6.7: live offers from the configured provider (Snapp Trip sandbox); no money moves
      need(req, 'POST'); const b = await body(req, ctx), pv = provider();
      if (typeof pv.search !== 'function') throw new AppError(501, 'SEARCH_NOT_SUPPORTED', 'This booking mode has no live search.');
      const q = V.searchBody(b), r = await wrap(() => pv.search(q));
      if (r.outcome !== 'success') throw new AppError(r.code === 'VALIDATION' ? 422 : 503, 'PROVIDER_SEARCH_FAILED', 'The flight search did not succeed. Nothing was booked. Please try again.');
      return send(200, { offers: r.offers, provider: pv.name, testMode: true, environment: 'sandbox' });
    }
    if (p === '/api/bookings/quote') { need(req, 'POST'); const b = V.quoteBody(await body(req, ctx)); return send(200, await wrap(() => svc.quote(cid, b))); }
    if (p === '/api/bookings') {
      if (req.method === 'GET') return send(200, { bookings: await wrap(() => svc.list(cid, Number(u.searchParams.get('limit')) || 50)), environment: 'sandbox' });
      need(req, 'POST'); const b = await body(req, ctx), r = await wrap(() => svc.createAndProcess({ customerId: cid, idemKey: idemOf(req, b), body: b, ctx: c }));
      return send(r.idempotentReplay ? 200 : 201, { booking: r, environment: 'sandbox' });
    }
    const m = NO.exec(p); if (!m) throw new AppError(404, 'NOT_FOUND', 'Unknown API route.');
    if (!m[2]) { need(req, 'GET'); return send(200, { booking: await wrap(() => svc.get(cid, m[1])), environment: 'sandbox' }); }
    if (m[2] === '/ticket') {   // R7.0 e-ticket PDF (ar|fa|en, with or without prices); only after the ticket was issued; owner of the booking only
      need(req, 'GET'); const b = await wrap(() => svc.get(cid, m[1]));
      return sendTicket(res, b, u.searchParams.get('lang'), u.searchParams.get('price') !== '0');
    }
    need(req, 'POST'); const b = await body(req, ctx); return send(200, { booking: await wrap(() => svc.cancel({ customerId: cid, bookingNo: m[1], idemKey: idemOf(req, b), body: b, ctx: c })), environment: 'sandbox' });
  }
  return { owns, handle, cfg, get service() { return service; } };
}
const TICKETABLE = new Set(['ticketed', 'partially_cancelled', 'cancelled', 'completed']);
async function sendTicket(res, b, lang, withPrice) {
  const { ticketPdf, LANGS } = require('../tickets/pdf');
  if (!TICKETABLE.has(b.status) || !b.ticketNo) throw new AppError(409, 'NO_TICKET', 'There is no issued ticket for this booking.');
  const l = LANGS.includes(lang) ? lang : 'en', buf = await ticketPdf(b, { lang: l, withPrice });
  res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': buf.length, 'Content-Disposition': 'attachment; filename="miri-ticket-' + b.bookingNo + '-' + l + '.pdf"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(buf); return true;
}
module.exports = { createBookingHandler, sendTicket };
