'use strict';
// R7.0 telecom routes (mobile top-up + internet packages).
//   Public:   GET  /api/telecom/products?country=IR|IQ&operator=..   active catalogue + whether sales are open
//   Customer: POST /api/telecom/orders { productCode, msisdn, expectedPriceToman } (Idempotency-Key); GET /api/telecom/orders
//   Staff:    GET  /api/admin/telecom/products | POST /api/admin/telecom/products/save   telecom.manage
//             GET  /api/admin/telecom/orders   telecom.manage (last 4 digits only)
//             POST /api/admin/telecom/orders/refund { orderNo, reason }   wallets.manage = owner only (moves money)
const { AppError } = require('../errors');
const OWNED = /^\/api\/(telecom\/(products|orders)|admin\/telecom\/(products(\/save)?|orders(\/refund)?))$/;
function createTelecomHandler({ telecom, accounts, staff }) {
  const bearer = req => { const m = /^Bearer\s+(\S+)$/.exec(String(req.headers.authorization || '')); return m ? m[1] : ''; };
  async function handle(req, res, ctx) {
    const u = new URL(req.url, 'http://local'), p = u.pathname; if (!OWNED.test(p)) return false;
    const t = telecom(); if (!t) throw new AppError(503, 'TELECOM_UNAVAILABLE', 'Top-up is not available.');
    const send = (b, s = 200) => { res.setHeader('Cache-Control', 'no-store'); ctx.json(res, s, b); return true; }, ipHash = staff ? staff.ipHash(ctx.ip) : null;
    const need = m => { if (req.method !== m) throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Use ' + m + '.'); };
    const obj = b => { if (!b || typeof b !== 'object' || Array.isArray(b)) throw new AppError(400, 'INVALID_JSON', 'Expected a JSON object.'); return b; };
    if (p === '/api/telecom/products') { need('GET'); return send(await t.catalogue({ country: u.searchParams.get('country') || undefined, operator: u.searchParams.get('operator') || undefined })); }
    if (p.startsWith('/api/admin/')) {
      if (!staff) throw new AppError(503, 'STAFF_UNAVAILABLE', 'Staff access is not configured.');
      if (p === '/api/admin/telecom/products') { need('GET'); await staff.authorize(req, 'telecom.manage'); return send({ products: await t.adminProducts() }); }
      if (p === '/api/admin/telecom/products/save') { need('POST'); const w = await staff.authorize(req, 'telecom.manage'); return send({ product: await t.adminSaveProduct(w, obj(await ctx.readJson(req)), { ipHash }) }); }
      if (p === '/api/admin/telecom/orders') { need('GET'); await staff.authorize(req, 'telecom.manage'); return send({ orders: await t.adminList({ status: u.searchParams.get('status') || undefined }) }); }
      need('POST'); const w = await staff.authorize(req, 'wallets.manage'); return send(await t.adminRefund(w, obj(await ctx.readJson(req)), { ipHash }));
    }
    const auth = await accounts.service.authenticate(bearer(req)), cid = auth.customer.customer_id;
    if (req.method === 'GET') return send({ orders: await t.list(cid) });
    need('POST');
    const r = await t.createOrder({ customerId: cid, idemKey: req.headers['idempotency-key'], body: obj(await ctx.readJson(req)), ctx: { ipHash } });
    return send({ order: r }, r.idempotentReplay ? 200 : 201);
  }
  return { owns: p => OWNED.test(p), handle };
}
module.exports = { createTelecomHandler };
