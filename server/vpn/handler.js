'use strict';
// CP7-VPN routes (candidate).
//   Customer (Bearer session, CORS like the other customer APIs):
//     POST /api/vpn/orders              { months, expectedPriceToman }   needs Idempotency-Key header
//     GET  /api/vpn/orders              own orders
//     GET  /api/vpn/orders/<VPN-XXXXXXXX>/delivery   decrypted sandbox configuration, owner only, never cached
//   Admin (same-origin, permission checked on the server):
//     GET  /api/admin/vpn/orders        vpn.manage (no delivery data)
//     POST /api/admin/vpn/orders/refund { orderNo, reason }   wallets.manage = owner only (moves money)
const { AppError } = require('../errors');
const OWNED = /^\/api\/(vpn\/orders(\/VPN-[A-Z0-9]{8}\/delivery)?|admin\/vpn\/orders(\/refund)?)$/;
function createVpnHandler({ vpn, accounts, staff, adminAuth }) {
  const bearer = req => { const m = /^Bearer\s+(\S+)$/.exec(String(req.headers.authorization || '')); return m ? m[1] : ''; };
  async function handle(req, res, ctx) {
    const u = new URL(req.url, 'http://local'), p = u.pathname; if (!OWNED.test(p)) return false;
    if (!vpn()) throw new AppError(503, 'VPN_UNAVAILABLE', 'VPN orders are unavailable.');
    const v = vpn(), send = b => { res.setHeader('Cache-Control', 'no-store'); ctx.json(res, 200, b); return true; };
    const ipHash = staff ? staff.ipHash(ctx.ip) : null;
    if (p.startsWith('/api/admin/')) {
      if (p === '/api/admin/vpn/orders') { if (req.method !== 'GET') throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Use GET.'); await staff.authorize(req, 'vpn.manage'); return send({ mode: v.mode, salesEnabled: false, orders: await v.adminList({ status: u.searchParams.get('status'), limit: u.searchParams.get('limit') }) }); }
      if (req.method !== 'POST') throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Use POST.'); adminAuth.csrf(req);
      const who = await staff.authorize(req, 'wallets.manage'), b = await ctx.readJson(req);
      if (!b || typeof b !== 'object' || typeof b.orderNo !== 'string') throw new AppError(400, 'VALIDATION', 'orderNo is required.');
      return send(await v.adminRefund(who, b, { ipHash }));
    }
    const auth = await accounts.service.authenticate(bearer(req)), cid = auth.customer.customer_id;
    if (p === '/api/vpn/orders' && req.method === 'POST') { const b = await ctx.readJson(req); if (!b || typeof b !== 'object' || Array.isArray(b)) throw new AppError(400, 'INVALID_JSON', 'Expected a JSON object.'); return send(await v.createOrder({ customerId: cid, idemKey: req.headers['idempotency-key'], body: b, ctx: { ipHash } })); }
    if (p === '/api/vpn/orders' && req.method === 'GET') return send({ mode: v.mode, orders: await v.list(cid) });
    if (req.method === 'GET') return send(await v.delivery(cid, p.split('/')[4], { ipHash }));
    throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.');
  }
  return { handle, owns: p => OWNED.test(p) };
}
module.exports = { createVpnHandler, OWNED };
