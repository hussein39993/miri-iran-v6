'use strict';
// R6.6 customer/public routes (CORS like the other customer APIs):
//   GET  /api/hotels                         active catalogue (assisted mode, no payment)
//   POST /api/hotels/requests                 { hotelSlug, roomCode, checkIn, checkOut, guests, note }   Bearer + Idempotency-Key
//   GET  /api/hotels/requests                 own requests
//   GET  /api/me/notifications                own notifications
//   POST /api/me/notifications/read           { ids: ["1","2"] }   own rows only
const { AppError } = require('../errors');
const N = require('../notify');
//   POST /api/hotels/requests/cancel          { requestNo }   own request (R7.1)
//   GET  /api/hotels/requests/HR-XXXXXXXX/voucher?lang=ar|fa|en   booking document PDF, confirmed own request (R7.1)
const OWNED = new Set(['/api/hotels', '/api/hotels/requests', '/api/hotels/requests/cancel', '/api/me/notifications', '/api/me/notifications/read']);
const VOUCHER = /^\/api\/hotels\/requests\/(HR-[A-Z0-9]{8})\/voucher$/;
const { hotelVoucherPdf } = require('../tickets/hotel-voucher');
async function sendVoucher(res, data, lang) {
  const pdf = await hotelVoucherPdf(data, { lang: ['ar', 'fa', 'en'].includes(lang) ? lang : 'en' });
  res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="miri-hotel-' + data.requestNo + '.pdf"', 'Cache-Control': 'no-store', 'Content-Length': pdf.length });
  res.end(pdf); return true;
}
function createHotelHandler({ hotels, accounts, staff }) {
  const bearer = req => { const m = /^Bearer\s+(\S+)$/.exec(String(req.headers.authorization || '')); return m ? m[1] : ''; };
  async function handle(req, res, ctx) {
    const u = new URL(req.url, 'http://local'), p = u.pathname, vm = VOUCHER.exec(p); if (!OWNED.has(p) && !vm) return false;
    const h = hotels(); if (!h) throw new AppError(503, 'HOTELS_UNAVAILABLE', 'Hotels are unavailable.');
    const send = b => { res.setHeader('Cache-Control', 'no-store'); ctx.json(res, 200, b); return true; };
    if (p === '/api/hotels') { if (req.method !== 'GET') throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Use GET.'); return send(await h.catalogue()); }
    const cid = (await accounts.service.authenticate(bearer(req))).customer.customer_id, ipHash = staff ? staff.ipHash(ctx.ip) : null;
    const body = async () => { const b = await ctx.readJson(req); if (!b || typeof b !== 'object' || Array.isArray(b)) throw new AppError(400, 'INVALID_JSON', 'Expected a JSON object.'); return b; };
    if (p === '/api/hotels/requests' && req.method === 'POST') return send(await h.createRequest(cid, req.headers['idempotency-key'], await body(), { ipHash }));
    if (p === '/api/hotels/requests' && req.method === 'GET') return send({ requests: await h.myRequests(cid) });
    if (p === '/api/hotels/requests/cancel' && req.method === 'POST') return send(await h.cancelMine(cid, await body(), { ipHash }));
    if (vm && req.method === 'GET') return sendVoucher(res, await h.voucherData(vm[1], cid), u.searchParams.get('lang'));
    if (p === '/api/me/notifications' && req.method === 'GET') return send({ notifications: await N.list(accounts.db, cid) });
    if (p === '/api/me/notifications/read' && req.method === 'POST') return send(await N.markRead(accounts.db, cid, (await body()).ids));
    throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.');
  }
  return { handle, owns: p => OWNED.has(p) || VOUCHER.test(p) };
}
module.exports = { createHotelHandler, sendVoucher };
