'use strict';
// R7.0 taxi routes. Customer (Bearer): POST /api/taxi/quote, POST /api/taxi/requests (Idempotency-Key), GET /api/taxi/requests,
// POST /api/taxi/requests/cancel { requestNo }. Staff: GET /api/admin/taxi/requests, POST /api/admin/taxi/requests/status (taxi.manage).
const { AppError } = require('../errors');
const OWNED = /^\/api\/(taxi\/(quote|requests(\/cancel)?)|admin\/taxi\/requests(\/status)?)$/;
function createTaxiHandler({ taxi, accounts, staff }) {
  const bearer = req => { const m = /^Bearer\s+(\S+)$/.exec(String(req.headers.authorization || '')); return m ? m[1] : ''; };
  async function handle(req, res, ctx) {
    const p = new URL(req.url, 'http://local').pathname; if (!OWNED.test(p)) return false;
    const t = taxi(); if (!t) throw new AppError(503, 'TAXI_UNAVAILABLE', 'Taxi requests are not available.');
    const send = (b, s = 200) => { res.setHeader('Cache-Control', 'no-store'); ctx.json(res, s, b); return true; }, ipHash = staff ? staff.ipHash(ctx.ip) : null;
    const need = m => { if (req.method !== m) throw new AppError(405, 'METHOD_NOT_ALLOWED', 'Use ' + m + '.'); };
    const obj = b => { if (!b || typeof b !== 'object' || Array.isArray(b)) throw new AppError(400, 'INVALID_JSON', 'Expected a JSON object.'); return b; };
    if (p.startsWith('/api/admin/')) {
      if (!staff) throw new AppError(503, 'STAFF_UNAVAILABLE', 'Staff access is not configured.');
      if (p === '/api/admin/taxi/requests') { need('GET'); await staff.authorize(req, 'taxi.manage'); const s = new URL(req.url, 'http://local').searchParams.get('status'); return send({ requests: await t.adminList({ status: s || undefined }) }); }
      need('POST'); const w = await staff.authorize(req, 'taxi.manage'); return send({ request: await t.setStatus(w, obj(await ctx.readJson(req)), { ipHash }) });
    }
    const auth = await accounts.service.authenticate(bearer(req)), cid = auth.customer.customer_id;
    if (p === '/api/taxi/quote') { need('POST'); return send(await t.quote(obj(await ctx.readJson(req)))); }
    if (p === '/api/taxi/requests/cancel') { need('POST'); const b = obj(await ctx.readJson(req)); return send({ request: await t.cancelOwn(cid, String(b.requestNo || '')) }); }
    if (req.method === 'GET') return send({ requests: await t.mine(cid) });
    need('POST'); const r = await t.create(cid, req.headers['idempotency-key'], obj(await ctx.readJson(req)), { ipHash });
    return send({ request: r }, r.idempotentReplay ? 200 : 201);
  }
  return { owns: p => OWNED.test(p), handle };
}
module.exports = { createTaxiHandler };
