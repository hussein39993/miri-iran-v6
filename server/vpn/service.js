'use strict';
// CP7-VPN order service (SANDBOX). Same money rules as wallet-paid bookings:
//  * reserve the price in ONE transaction with the order row (wallet row locked FIRST: no deadlock between parallel orders);
//  * call the provider with no transaction open; capture only on a definite success, release only on a definite rejection;
//  * an unknown answer keeps the money reserved and waits for recovery (lookup), never guesses;
//  * one (customer, Idempotency-Key) = one order = at most one charge; delivery data is stored encrypted and shown only to its owner.
const crypto = require('crypto');
const { AppError } = require('../errors');
const M = require('../ledger/money');
const { createLedgerService } = require('../ledger/service');
const { writeAudit, stable } = require('../customers/audit');
const { callProvider } = require('./provider');
const { notify } = require('../notify');
const SYS = { type: 'system', id: 'vpn-service' }, HOLD_SEC = 24 * 3600;
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', orderNo = () => 'VPN-' + Array.from(crypto.randomBytes(8)).map(b => ALPHA[b % 32]).join('');
const COLS = 'id, order_no, customer_id, wallet_id, months, price_toman, price_iqd, mode, status, idempotency_key, request_hash, provider, provider_request_key, provider_ref, reservation_id, capture_tx_id, refund_tx_id, delivery_enc, expires_at, delivered_at, created_at, updated_at';

function createVpnService({ db, ledgerRepo, ledgerCfg, provider, pepper, mode = 'off', logger = {}, now = () => new Date(), providerTimeoutMs = 15000 }) {
  if (!pepper || String(pepper).length < 32) throw new Error('SESSION_PEPPER (32+ characters) is required for VPN delivery encryption.');
  const key = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(String(pepper)), Buffer.from('miri-vpn'), Buffer.from('delivery-v1'), 32));
  const enc = s => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv), ct = Buffer.concat([c.update(s, 'utf8'), c.final()]); return 'v1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64'); };
  const dec = s => { const b = Buffer.from(String(s).slice(3), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); };
  const ledgerIn = c => createLedgerService({ db: { tx: fn => fn(c), query: (...a) => c.query(...a) }, repo: ledgerRepo, cfg: ledgerCfg, logger, now });
  const audit = (c, ctx, actor, action, o, meta) => writeAudit(c, { actorType: actor.type, actorId: actor.id, action, entityType: 'vpn_order', entityId: o.order_no, ipHash: (ctx && ctx.ipHash) || null, meta }, now);
  const ev = (c, o, kind, from, to, actor) => c.query('INSERT INTO vpn_order_events (order_id, kind, from_status, to_status, actor) VALUES ($1,$2,$3,$4,$5)', [o.id, kind, from, to, actor.type + ':' + actor.id]);
  const setStatus = async (c, id, to, patch = {}) => {
    const sets = ['status = $2', 'updated_at = now()'], vals = [id, to];
    for (const [k, v] of Object.entries(patch)) { if (!['provider_ref', 'capture_tx_id', 'refund_tx_id', 'delivery_enc', 'delivered_at', 'expires_at'].includes(k)) throw new Error('BAD_PATCH'); vals.push(v); sets.push(k + ' = $' + vals.length); }
    return (await c.query('UPDATE vpn_orders SET ' + sets.join(', ') + ' WHERE id = $1 RETURNING ' + COLS, vals)).rows[0];
  };
  // Unknown outcome: keep the money reserved for 30 days in the SAME transaction, so the generic expiry job can never release it by guessing.
  const extendHold = (c, reservationId) => c.query("UPDATE wallet_reservations SET expires_at = GREATEST(COALESCE(expires_at, now()), now() + interval '30 days'), updated_at = now() WHERE id = $1 AND status = 'active'", [reservationId]);
  const lock = async (c, id) => (await c.query('SELECT ' + COLS + ' FROM vpn_orders WHERE id = $1 FOR UPDATE', [id])).rows[0];
  const view = o => ({ orderNo: o.order_no, status: o.status, months: o.months, priceToman: Number(o.price_toman), priceIqd: o.price_iqd == null ? null : Number(o.price_iqd), environment: 'sandbox', sandbox: true,
    deliveryAvailable: o.status === 'delivered', uncertain: o.status === 'provision_unknown', createdAt: o.created_at, deliveredAt: o.delivered_at });
  const enabled = () => { if (mode !== 'sandbox') throw new AppError(403, 'VPN_SALES_DISABLED', 'VPN subscriptions are not on sale yet.'); };

  async function createOrder({ customerId, idemKey, body, ctx = {} }) {
    enabled();
    const k = M.idempotencyKey(idemKey);
    const months = body && body.months, expected = body && body.expectedPriceToman;
    if (![1, 3, 6, 12].includes(months) || !Number.isSafeInteger(expected) || expected <= 0 || Object.keys(body).some(x => !['months', 'expectedPriceToman'].includes(x)))
      throw new AppError(400, 'VALIDATION', 'Choose a package and confirm its price.', { months: 'invalid' });
    const pkg = (await db.query('SELECT months, iqd_price, toman_price FROM vpn_packages WHERE months = $1', [months])).rows[0];
    if (!pkg || pkg.toman_price == null) throw new AppError(409, 'PACKAGE_UNAVAILABLE', 'This package has no price yet.');
    const price = Number(pkg.toman_price);
    if (price !== expected) throw new AppError(409, 'PRICE_CHANGED', 'The price changed. Review the new price and confirm again.', { newPriceToman: price });
    const hash = crypto.createHmac('sha256', key).update(stable(['vpn-create', months, price])).digest('hex'), reqKey = 'vpn-' + crypto.createHash('sha256').update(customerId + '|' + k).digest('hex').slice(0, 40);
    const attempt = () => db.tx(async c => {
      const ex = (await c.query('SELECT ' + COLS + ' FROM vpn_orders WHERE customer_id = $1 AND idempotency_key = $2', [customerId, k])).rows[0];
      if (ex) { if (ex.request_hash !== hash) throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used for a different order. Use a new key.'); return { o: ex, replay: true }; }
      const w0 = await ledgerRepo.getWalletByCustomerId(c, customerId); if (!w0) throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet not found.');
      await ledgerRepo.lockWallet(c, w0.id);   // lock order: wallet first (see R6.1 booking deadlock fix)
      const no = orderNo();
      let o = (await c.query('INSERT INTO vpn_orders (order_no, customer_id, wallet_id, months, price_toman, price_iqd, mode, status, idempotency_key, request_hash, provider, provider_request_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ' + COLS,
        [no, customerId, w0.id, months, price, pkg.iqd_price == null ? null : Number(pkg.iqd_price), 'sandbox', 'funds_held', k, hash, provider.name, reqKey])).rows[0];
      const r = await ledgerIn(c).reserve({ actor: SYS, ctx, idemKey: 'vpn:' + no + ':reserve', target: { customerId }, amount: price, reference: { type: 'vpn_order', id: no }, description: 'VPN subscription ' + no, expiresInSec: HOLD_SEC });   // INSUFFICIENT_FUNDS aborts all
      o = (await c.query('UPDATE vpn_orders SET reservation_id = $2 WHERE id = $1 RETURNING ' + COLS, [o.id, r.reservation.id])).rows[0];
      await ev(c, o, 'created', null, 'funds_held', { type: 'customer', id: customerId });
      await audit(c, ctx, { type: 'customer', id: customerId }, 'vpn_order_created', o, { months, priceToman: price, mode: 'sandbox' });
      return { o, replay: false };
    });
    let out; try { out = await attempt(); } catch (e) { if (e && e.code === '23505') out = await attempt(); else throw e; }   // two identical requests raced: read the winner
    if (out.replay || out.o.status !== 'funds_held') return { ...view(out.o), idempotentReplay: out.replay };
    const done = await provision(out.o.id, ctx);
    return { ...view(done), idempotentReplay: false };
  }

  async function provision(id, ctx = {}) {
    const st = await db.tx(async c => { const o = await lock(c, id); if (!o || o.status !== 'funds_held') return { skip: o }; const u = await setStatus(c, id, 'provisioning'); await ev(c, o, 'provision_started', 'funds_held', 'provisioning', SYS); return { o: u }; });
    if (st.skip !== undefined) return st.skip;
    const res = await callProvider(() => provider.create(st.o.provider_request_key, { months: st.o.months, orderNo: st.o.order_no }), providerTimeoutMs);   // no transaction open
    return applyResult(id, res, ctx, 'provisioning');
  }
  async function applyResult(id, res, ctx, expect) {
    return db.tx(async c => {
      const o = await lock(c, id); if (!o || o.status !== expect) return o;
      if (res.outcome === 'success' && res.config) {
        const cap = await ledgerIn(c).capture({ actor: SYS, ctx, idemKey: 'vpn:' + o.order_no + ':capture', reservationId: o.reservation_id, amount: null, description: 'VPN delivered ' + o.order_no });
        const u = await setStatus(c, id, 'delivered', { provider_ref: res.ref, capture_tx_id: cap.transaction.id, delivery_enc: enc(res.config), delivered_at: now(), expires_at: new Date(now().getTime() + o.months * 30 * 86400000) });
        await ev(c, o, 'delivered', expect, 'delivered', SYS); await audit(c, ctx, SYS, 'vpn_order_delivered', o, { providerRef: res.ref }); await notify(c, o.customer_id, 'vpn_delivered', { orderNo: o.order_no });
        return u;
      }
      if (res.outcome === 'rejected' || (res.outcome === 'success' && res.status === 'not_found' && provider.capabilities.lookupAuthoritative)) {
        await ledgerIn(c).release({ actor: SYS, ctx, idemKey: 'vpn:' + o.order_no + ':release', reservationId: o.reservation_id, amount: null, description: 'VPN order failed ' + o.order_no });
        const u = await setStatus(c, id, 'failed'); await ev(c, o, 'failed', expect, 'failed', SYS); await audit(c, ctx, SYS, 'vpn_order_failed', o, { reason: res.reason || res.status }); await notify(c, o.customer_id, 'vpn_failed', { orderNo: o.order_no });
        return u;
      }
      if (expect === 'provisioning') { await extendHold(c, o.reservation_id); const u = await setStatus(c, id, 'provision_unknown'); await ev(c, o, 'provider_unknown', 'provisioning', 'provision_unknown', SYS); return u; }   // money stays reserved
      return o;
    });
  }
  // Recovery: resolve unknown outcomes by looking the request up at the provider. Never re-creates, never guesses.
  async function recover({ ctx = {}, limit = 50 } = {}) {
    const rows = (await db.query("SELECT id, provider_request_key FROM vpn_orders WHERE status = 'provision_unknown' OR (status = 'provisioning' AND updated_at < now() - interval '2 minutes') ORDER BY created_at LIMIT $1", [limit])).rows, out = [];
    for (const r of rows) {
      await db.tx(async c => { const o = await lock(c, r.id); if (o && o.status === 'provisioning') { await extendHold(c, o.reservation_id); await setStatus(c, r.id, 'provision_unknown'); await ev(c, o, 'provider_unknown', 'provisioning', 'provision_unknown', SYS); } });
      const res = await callProvider(() => provider.lookup(r.provider_request_key), providerTimeoutMs);
      const look = res.outcome === 'success' && res.status === 'active' ? { outcome: 'success', ref: res.ref, config: res.config } : res;
      const o = await applyResult(r.id, look, ctx, 'provision_unknown'); out.push({ orderNo: o.order_no, status: o.status });
    }
    return out;
  }
  async function list(customerId) { return (await db.query('SELECT ' + COLS + ' FROM vpn_orders WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 50', [customerId])).rows.map(view); }
  // Delivery: decrypted only for the customer who owns the order (ownership is part of the query).
  async function delivery(customerId, no, ctx = {}) {
    const o = (await db.query('SELECT ' + COLS + ' FROM vpn_orders WHERE customer_id = $1 AND order_no = $2', [customerId, no])).rows[0];
    if (!o) throw new AppError(404, 'NOT_FOUND', 'Order not found.');
    if (o.status !== 'delivered') throw new AppError(409, 'NOT_DELIVERED', 'This subscription is not active.');
    await db.tx(c => audit(c, ctx, { type: 'customer', id: customerId }, 'vpn_delivery_viewed', o, {}));
    return { orderNo: o.order_no, sandbox: true, config: dec(o.delivery_enc), expiresAt: o.expires_at };
  }
  async function adminList({ status, limit = 100 } = {}) {
    const args = [Math.min(200, Math.max(1, Number(limit) || 100))], where = status && /^[a-z_]{3,20}$/.test(status) ? (args.push(status), 'WHERE o.status = $2') : '';
    return (await db.query(`SELECT o.order_no, o.status, o.months, o.price_toman::text, o.price_iqd::text, o.mode, o.provider, o.created_at, o.delivered_at, c.customer_no
      FROM vpn_orders o JOIN customers c ON c.id = o.customer_id ${where} ORDER BY o.created_at DESC LIMIT $1`, args)).rows;   // never the delivery data
  }
  // Owner-only (money): full refund of a delivered order; revokes at the provider first.
  async function adminRefund(actor, { orderNo: no, reason }, ctx = {}) {
    if (typeof reason !== 'string' || reason.trim().length < 3 || reason.length > 300) throw new AppError(400, 'VALIDATION', 'A reason is required.', { reason: 'required' });
    const o0 = (await db.query('SELECT ' + COLS + ' FROM vpn_orders WHERE order_no = $1', [no])).rows[0];
    if (!o0) throw new AppError(404, 'NOT_FOUND', 'Order not found.');
    if (o0.status === 'refunded') return { ...view(o0), idempotentReplay: true };
    if (o0.status !== 'delivered') throw new AppError(409, 'NOT_REFUNDABLE', 'Only a delivered order can be refunded.');
    const rv = await callProvider(() => provider.revoke(o0.provider_ref), providerTimeoutMs);
    if (rv.outcome !== 'success') throw new AppError(503, 'PROVIDER_UNAVAILABLE', 'Could not revoke at the provider. Nothing was refunded.');
    return db.tx(async c => {
      const o = await lock(c, o0.id); if (o.status === 'refunded') return { ...view(o), idempotentReplay: true };
      const r = await ledgerIn(c).refund({ actor: SYS, ctx, idemKey: 'vpn:' + o.order_no + ':refund', transactionId: o.capture_tx_id, amount: Number(o.price_toman), description: 'VPN refund ' + o.order_no });
      const u = await setStatus(c, o.id, 'refunded', { refund_tx_id: r.transaction.id });
      await ev(c, o, 'refunded', 'delivered', 'refunded', { type: 'admin', id: actor.actorId }); await audit(c, ctx, { type: 'admin', id: actor.actorId }, 'vpn_order_refunded', o, { reason: reason.trim() }); await notify(c, o.customer_id, 'vpn_refunded', { orderNo: o.order_no });
      return { ...view(u), idempotentReplay: false };
    });
  }
  return { createOrder, provision, recover, list, delivery, adminList, adminRefund, mode, _enc: enc, _dec: dec };
}
module.exports = { createVpnService };
