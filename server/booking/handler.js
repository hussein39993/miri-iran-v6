'use strict';
// HTTP layer for flight bookings (Stage 3C milestone 2, SANDBOX). OFF unless BOOKINGS_ENABLED=true (then the old "not implemented" stubs stay in charge).
//   POST /api/bookings/quote            { offerId, passengerCount }                       price, fee, refund policy, balance check (no money moves)
//   GET|POST /api/bookings/saved-passengers, POST .../<id> (edit), POST .../<id>/delete                  R7.2 saved travellers (consent, encrypted)
//   POST /api/bookings/reprice          { offerId, adult, child, infant }                 R7.2: the same flight for a new passenger mix (no money moves)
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
const crypto = require('crypto');
const { writeAudit } = require('../customers/audit');
const { createSavedPassengers } = require('./saved-passengers');
const { createPiiCipher } = require('./crypto');
const SAVED = /^\/api\/bookings\/saved-passengers(?:\/([0-9a-f-]{36})(\/delete)?)?$/;   // R7.2 "my travellers" (POST only for writes: the owner-only guard allows GET/POST)
const OWNED = /^\/api\/(bookings(\/|$)|tickets\/verify$)/, NO = /^\/api\/bookings\/(BK-[A-Z2-9]{8})(\/cancel|\/ticket|\/ticket\/email)?$/;

function createBookingHandler(o = {}) {
  const env = o.env || process.env, logger = o.logger || {}, cfg = o.cfg || loadBookingConfig(env), accounts = o.accounts, lcfg = o.ledgerCfg || loadLedgerConfig(env);
  const log = (l, m, x) => { try { if (logger[l]) logger[l](m, x); } catch (_) { /* ignore */ } };
  let service = o.service || null, limiter = o.limiter || null, saved = null;
  const pepper = () => (accounts && accounts.cfg && accounts.cfg.pepper) || '';
  const owns = p => cfg.enabled && OWNED.test(p);
  let prov = o.provider || null; const provider = () => prov || (prov = createFlightProvider(cfg, { env, send: o.providerSend }));
  function ready() {
    if (!cfg.configured) throw new AppError(503, 'BOOKINGS_NOT_CONFIGURED', 'Bookings are not configured on the server: ' + cfg.problems.join('; '));
    if (!lcfg.enabled || !lcfg.configured) throw new AppError(503, 'WALLET_NOT_CONFIGURED', 'The wallet is not configured for sandbox mode.');
    const st = accounts && accounts.state ? accounts.state.status : 'disabled';
    if (st === 'disabled') throw new AppError(503, 'ACCOUNTS_NOT_CONFIGURED', 'Customer accounts are not configured on the server yet.');
    if (st !== 'ready') throw new AppError(503, 'BOOKINGS_STARTING', 'The server is getting ready. Please try again in a moment.');
    if (!service) service = createBookingService({ db: accounts.db, store, ledgerRepo, ledgerCfg: lcfg, provider: provider(), cfg, logger, settings: o.settings || null, rates: o.rates || null });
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
    if (p === '/api/tickets/verify') {   // R7.2 public QR check: booking status and route only, never a passenger name or document
      need(req, 'GET'); await wrap(() => limiter.hit(res, 'ticket-verify', c.ipHash || 'ip', 30, 60));
      const no = u.searchParams.get('b') || '', px = u.searchParams.get('p') || '', tok = u.searchParams.get('t') || '';
      let out = { valid: false };
      if (/^BK-[A-Z2-9]{8}$/.test(no) && /^[0-8]$/.test(px) && /^[A-Za-z0-9_-]{22}$/.test(tok) && crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(verifyToken(cfg.piiKey, no, Number(px))))) {
        const r = (await accounts.db.query("SELECT status, price_snapshot->'itinerary' AS it, (price_snapshot->>'simulated')::boolean AS sim, (SELECT count(*)::int FROM booking_passengers bp WHERE bp.booking_id = b.id) AS n, (SELECT cancelled_at IS NOT NULL FROM booking_passengers bp WHERE bp.booking_id = b.id AND bp.position = $2) AS pc FROM flight_bookings b WHERE booking_no = $1", [no, Number(px) + 1])).rows[0];
        if (r) out = { valid: true, bookingNo: no, passenger: Number(px) + 1, passengers: r.n, status: r.pc ? 'cancelled' : r.status, demo: r.sim !== false, notValidForTravel: true, from: r.it && r.it.from, to: r.it && r.it.to, departureDate: r.it && String(r.it.departureAt || '').slice(0, 10) };
      }
      if (/json/.test(String(req.headers.accept || ''))) { ctx.json(res, 200, out); return true; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Referrer-Policy': 'no-referrer' });
      res.end(verifyPage(out)); return true;
    }
    const auth = await wrap(() => accounts.service.authenticate(bearer(req))), cid = auth.customer.customer_id, write = req.method === 'POST' && p !== '/api/bookings/search' && p !== '/api/bookings/reprice';   // search is a read (its own provider quota applies)
    await wrap(() => limiter.hit(res, write ? 'booking-w' : 'booking-r', cid, write ? cfg.writesPerMin : cfg.readsPerMin, 60));
    const send = (code, r) => { ctx.json(res, code, r); return true; };
    if (p === '/api/bookings/search') {   // R6.7: live offers from the configured provider (Snapp Trip sandbox); no money moves
      need(req, 'POST'); const b = await body(req, ctx), pv = provider();
      if (typeof pv.search !== 'function') throw new AppError(501, 'SEARCH_NOT_SUPPORTED', 'This booking mode has no live search.');
      const q = V.searchBody(b), r = await wrap(() => pv.search(q));
      if (r.outcome !== 'success') throw new AppError(r.code === 'VALIDATION' ? 422 : 503, 'PROVIDER_SEARCH_FAILED', 'The flight search did not succeed. Nothing was booked. Please try again.');
      return send(200, { offers: r.offers, provider: pv.name, testMode: true, environment: 'sandbox' });
    }
    const sm = SAVED.exec(p);
    if (sm) {
      if (!saved) saved = createSavedPassengers({ db: accounts.db, cipher: createPiiCipher(cfg.piiKey) });
      if (!sm[1]) { if (req.method === 'GET') return send(200, { passengers: await wrap(() => saved.list(cid)), max: saved.MAX }); need(req, 'POST'); const b = await body(req, ctx); return send(201, { passenger: await wrap(() => saved.create(cid, b, c)) }); }
      need(req, 'POST'); const b = await body(req, ctx);
      return send(200, sm[2] ? await wrap(() => saved.remove(cid, sm[1], c)) : { passenger: await wrap(() => saved.update(cid, sm[1], b, c)) });
    }
    if (p === '/api/bookings/scan-report') {   // R7.2.1 opt-in technical scan report: measurements only, never passport content
      need(req, 'POST'); await wrap(() => limiter.hit(res, 'scan-report', cid, 10, 3600)); const b = await body(req, ctx);
      return send(201, await wrap(() => require('./scan-report').saveReport(accounts.db, cid, b, c)));
    }
    if (p === '/api/bookings/reprice') { need(req, 'POST'); const b = V.repriceBody(await body(req, ctx)); return send(200, await wrap(() => svc.reprice(cid, b))); }   // R7.2 add/remove a passenger: price only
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
      return sendTicket(res, b, u.searchParams.get('lang'), u.searchParams.get('price') !== '0', { pax: u.searchParams.get('pax'), inline: u.searchParams.get('inline') === '1', key: cfg.piiKey, env,
        audit: meta => accounts.db.tx(t => writeAudit(t, { actorType: 'customer', actorId: cid, action: 'ticket_downloaded', entityType: 'booking', entityId: b.bookingNo, ipHash: c.ipHash || null, meta })) });
    }
    if (m[2] === '/ticket/email') {   // R7.2 the ticket to the account's own e-mail only (no free address: nobody can mail a ticket to strangers)
      need(req, 'POST'); const bb = await body(req, ctx), b = await wrap(() => svc.get(cid, m[1]));
      await wrap(() => limiter.hit(res, 'ticket-mail', cid, 3, 600));
      return send(200, await mailTicket(b, bb, { env, key: cfg.piiKey, to: auth.customer.email, lang: auth.customer.preferred_lang,
        audit: meta => accounts.db.tx(t => writeAudit(t, { actorType: 'customer', actorId: cid, action: 'ticket_emailed', entityType: 'booking', entityId: b.bookingNo, ipHash: c.ipHash || null, meta })) }));
    }
    need(req, 'POST'); const b = await body(req, ctx); return send(200, { booking: await wrap(() => svc.cancel({ customerId: cid, bookingNo: m[1], idemKey: idemOf(req, b), body: b, ctx: c })), environment: 'sandbox' });
  }
  return { owns, handle, cfg, get service() { return service; } };
}
const TICKETABLE = new Set(['ticketed', 'partially_cancelled', 'cancelled', 'completed']);
// R7.2 QR token: HMAC over booking number + passenger index (key derived from BOOKING_PII_KEY). The check page shows status only.
const verifyToken = (key, no, pax) => crypto.createHmac('sha256', crypto.createHash('sha256').update('miri-ticket-verify|' + key).digest()).update(no + '|' + pax).digest('base64url').slice(0, 22);
const publicBase = env => String(env.PUBLIC_URL || env.FRONTEND_URL || 'https://miri-iran-v6.onrender.com').replace(/\/+$/, '');
const verifyUrlOf = (env, key, no) => i => publicBase(env) + '/api/tickets/verify?b=' + no + '&p=' + i + '&t=' + verifyToken(key, no, i);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
function verifyPage(o) {
  const st = { ticketed: ['صادرة', 'صادر شده', 'Issued'], cancelled: ['ملغاة', 'لغو شده', 'Cancelled'], partially_cancelled: ['ملغاة جزئياً', 'لغو جزئی', 'Partly cancelled'], completed: ['مكتملة', 'انجام شده', 'Completed'] }[o.status] || [o.status, o.status, o.status];
  const body = !o.valid ? '<p>✗ التذكرة غير معروفة · بلیت شناخته نشد · Unknown ticket</p>'
    : '<p><b>' + esc(o.bookingNo) + '</b> · ' + esc(o.passenger) + '/' + esc(o.passengers) + '</p><p>' + esc(o.from) + ' → ' + esc(o.to) + ' · ' + esc(o.departureDate) + '</p><p>' + esc(st[0]) + ' · ' + esc(st[1]) + ' · ' + esc(st[2]) + '</p>'
      + (o.demo ? '<p style="color:#c0392b;font-weight:700">DEMO — NOT VALID FOR TRAVEL</p>' : '');
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Miri Iran ticket check</title><body style="font:16px/1.6 system-ui,Tahoma,sans-serif;max-width:520px;margin:40px auto;padding:0 16px"><h1 style="font-size:20px">Miri Iran</h1>' + body + '</body></html>';
}
// passenger type for the ticket (from the birth date at departure); the view of a booking keeps only what the customer already sees
function ticketView(b) { const day = String(b.departureAt || '').slice(0, 10); return { ...b, passengers: (b.passengers || []).map(p => ({ ...p })) , fx: b.fx || null, day }; }
async function sendTicket(res, b, lang, withPrice, o = {}) {
  const { ticketPdf, LANGS } = require('../tickets/pdf');
  if (!TICKETABLE.has(b.status) || !b.ticketNo) throw new AppError(409, 'NO_TICKET', 'There is no issued ticket for this booking.');
  const l = LANGS.includes(lang) ? lang : 'en', pax = o.pax === undefined || o.pax === null || o.pax === '' ? null : Number(o.pax);
  if (pax !== null && (!Number.isInteger(pax) || pax < 0 || pax >= (b.passengers || []).length)) throw new AppError(422, 'VALIDATION_ERROR', 'Some fields are invalid.', { pax: 'invalid' });
  const buf = await ticketPdf(ticketView(b), { lang: l, withPrice, pax, verifyUrl: o.key ? verifyUrlOf(o.env || process.env, o.key, b.bookingNo) : null, contact: (o.env || process.env).CONTACT_LINE || null, demo: true });
  if (o.audit) await o.audit({ lang: l, withPrice: !!withPrice, pax: pax === null ? 'all' : pax + 1 });   // every issue / re-download is recorded (no personal data)
  const name = 'miri-ticket-' + b.bookingNo + '-' + l + (withPrice ? '' : '-noprice') + (pax === null ? '' : '-p' + (pax + 1)) + '.pdf';
  res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': buf.length, 'Content-Disposition': (o.inline ? 'inline' : 'attachment') + '; filename="' + name + '"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(buf); return true;
}
async function mailTicket(b, body, o) {
  const { ticketPdf, LANGS } = require('../tickets/pdf'), md = require('../customers/mail-delivery'), env = o.env || process.env;
  if (!TICKETABLE.has(b.status) || !b.ticketNo) throw new AppError(409, 'NO_TICKET', 'There is no issued ticket for this booking.');
  if (String(env.MAIL_DELIVERY || 'off') === 'off' || md.mailProblems(env).length) throw new AppError(503, 'MAIL_NOT_CONFIGURED', 'E-mail is not available right now. Download the ticket instead.');
  if (!o.to || !md.recipientGuard(env)(o.to)) throw new AppError(403, 'MAIL_RECIPIENT_NOT_ALLOWED', 'In the test stage tickets are e-mailed only to the approved test addresses.');
  const l = LANGS.includes(body && body.lang) ? body.lang : (LANGS.includes(o.lang) ? o.lang : 'en'), wp = !(body && body.price === false), pax = body && Number.isInteger(body.pax) ? body.pax : null;
  if (pax !== null && (pax < 0 || pax >= (b.passengers || []).length)) throw new AppError(422, 'VALIDATION_ERROR', 'Some fields are invalid.', { pax: 'invalid' });
  const buf = await ticketPdf(ticketView(b), { lang: l, withPrice: wp, pax, verifyUrl: verifyUrlOf(env, o.key, b.bookingNo), contact: env.CONTACT_LINE || null, demo: true });
  const subj = { ar: 'تذكرة ميري إيران ' + b.bookingNo, fa: 'بلیت میری ایران ' + b.bookingNo, en: 'Miri Iran ticket ' + b.bookingNo }[l];
  const text = { ar: 'مرحباً،\nتجد تذكرتك مرفقة.\nنسخة تجريبية: غير صالحة للسفر (DEMO — NOT VALID FOR TRAVEL).', fa: 'سلام،\nبلیت شما پیوست است.\nنسخه آزمایشی: برای سفر معتبر نیست (DEMO — NOT VALID FOR TRAVEL).', en: 'Hello,\nYour ticket is attached.\nTest copy: DEMO — NOT VALID FOR TRAVEL.' }[l];
  const r = await md.sendMail({ env, message: { to_email: o.to, subject: subj, body: text, attachments: [{ filename: 'miri-ticket-' + b.bookingNo + '-' + l + '.pdf', content: buf }] } });
  if (o.audit) await o.audit({ lang: l, withPrice: wp, pax: pax === null ? 'all' : pax + 1, sent: !!r.ok });
  if (!r.ok) throw new AppError(503, 'MAIL_SEND_FAILED', 'The e-mail could not be sent. Download the ticket instead.');
  return { sent: true };
}
module.exports = { createBookingHandler, sendTicket, verifyToken };
