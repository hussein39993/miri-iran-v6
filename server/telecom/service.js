'use strict';
// R7.0 telecom orders (SANDBOX): mobile top-up and internet packages paid from the wallet.
// Same money rules as VPN and bookings: hold the price in ONE transaction with the order (wallet row locked first), call the supplier with no
// transaction open, capture only on a definite success, release only on a definite rejection, keep the hold on an unknown answer and resolve it
// by lookup. One (customer, Idempotency-Key) = one order = at most one charge. The phone number is stored encrypted.
const crypto = require('crypto');
const { AppError } = require('../errors');
const M = require('../ledger/money');
const { createLedgerService } = require('../ledger/service');
const { writeAudit, stable } = require('../customers/audit');
const { callProvider } = require('../vpn/provider');
const { notify } = require('../notify');
const SYS = { type: 'system', id: 'telecom-service' }, HOLD_SEC = 24 * 3600;
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', orderNo = () => 'TEL-' + Array.from(crypto.randomBytes(8)).map(b => ALPHA[b % 32]).join('');
const OPERATORS = { mci: 'IR', irancell: 'IR', rightel: 'IR', asiacell: 'IQ', zain: 'IQ', korek: 'IQ' };
// Mobile numbers: Iran 09xxxxxxxxx / +989xxxxxxxxx; Iraq 07xxxxxxxxx / +9647xxxxxxxxx. Normalised to international digits.
function normMsisdn(raw, country) {
  const d = String(raw || '').replace(/[\s()-]/g, '').replace(/[۰-۹]/g, c => '۰۱۲۳۴۵۶۷۸۹'.indexOf(c)).replace(/[٠-٩]/g, c => '٠١٢٣٤٥٦٧٨٩'.indexOf(c));
  if (country === 'IR') { const m = /^(?:\+98|0098|0)?(9\d{9})$/.exec(d); return m ? '98' + m[1] : null; }
  if (country === 'IQ') { const m = /^(?:\+964|00964|0)?(7\d{9})$/.exec(d); return m ? '964' + m[1] : null; }
  return null;
}
const COLS = 'id, order_no, customer_id, wallet_id, product_id, msisdn_enc, msisdn_last4, price_toman, mode, status, idempotency_key, request_hash, provider, provider_request_key, provider_ref, reservation_id, capture_tx_id, refund_tx_id, created_at, updated_at';
const PCOLS = 'id, code, country, operator, kind, name_ar, name_fa, name_en, face_value, data_mb, validity_days, price_toman, price_iqd, active, updated_by, updated_at';

function createTelecomService({ db, ledgerRepo, ledgerCfg, provider, pepper, mode = 'off', logger = {}, now = () => new Date(), providerTimeoutMs = 15000 }) {
  if (!pepper || String(pepper).length < 32) throw new Error('SESSION_PEPPER (32+ characters) is required for telecom number encryption.');
  const key = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(String(pepper)), Buffer.from('miri-telecom'), Buffer.from('msisdn-v1'), 32));
  const enc = s => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv), ct = Buffer.concat([c.update(s, 'utf8'), c.final()]); return 'v1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64'); };
  const dec = s => { const b = Buffer.from(String(s).slice(3), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); };
  const ledgerIn = c => createLedgerService({ db: { tx: fn => fn(c), query: (...a) => c.query(...a) }, repo: ledgerRepo, cfg: ledgerCfg, logger, now });
  const audit = (c, ctx, actor, action, o, meta) => writeAudit(c, { actorType: actor.type, actorId: actor.id, action, entityType: 'telecom_order', entityId: o.order_no, ipHash: (ctx && ctx.ipHash) || null, meta }, now);
  const ev = (c, o, kind, from, to, actor) => c.query('INSERT INTO telecom_order_events (order_id, kind, from_status, to_status, actor) VALUES ($1,$2,$3,$4,$5)', [o.id, kind, from, to, actor.type + ':' + actor.id]);
  const lock = async (c, id) => (await c.query('SELECT ' + COLS + ' FROM telecom_orders WHERE id = $1 FOR UPDATE', [id])).rows[0];
  const extendHold = (c, rid) => c.query("UPDATE wallet_reservations SET expires_at = GREATEST(COALESCE(expires_at, now()), now() + interval '30 days'), updated_at = now() WHERE id = $1 AND status = 'active'", [rid]);
  const setStatus = async (c, id, to, patch = {}) => {
    const sets = ['status = $2', 'updated_at = now()'], vals = [id, to];
    for (const [k, v] of Object.entries(patch)) { if (!['provider_ref', 'capture_tx_id', 'refund_tx_id'].includes(k)) throw new Error('BAD_PATCH'); vals.push(v); sets.push(k + ' = $' + vals.length); }
    return (await c.query('UPDATE telecom_orders SET ' + sets.join(', ') + ' WHERE id = $1 RETURNING ' + COLS, vals)).rows[0];
  };
  const pview = p => ({ code: p.code, country: p.country, operator: p.operator, kind: p.kind, name: { ar: p.name_ar, fa: p.name_fa, en: p.name_en }, faceValue: p.face_value == null ? null : Number(p.face_value),
    dataMb: p.data_mb, validityDays: p.validity_days, priceToman: p.price_toman == null ? null : Number(p.price_toman), priceIqd: p.price_iqd == null ? null : Number(p.price_iqd) });
  const view = (o, p) => ({ orderNo: o.order_no, status: o.status, priceToman: Number(o.price_toman), msisdnLast4: o.msisdn_last4, product: p ? pview(p) : undefined, environment: 'sandbox', sandbox: true,
    uncertain: o.status === 'fulfil_unknown', createdAt: o.created_at });
  const enabled = () => { if (mode !== 'sandbox') throw new AppError(403, 'TELECOM_SALES_DISABLED', 'Top-up and internet packages are not on sale yet.'); };

  async function catalogue({ country, operator } = {}) {
    const args = [], where = ['active'];
    if (country) { if (!['IR', 'IQ'].includes(country)) throw new AppError(400, 'VALIDATION', 'Unknown country.'); args.push(country); where.push('country = $' + args.length); }
    if (operator) { if (!OPERATORS[operator]) throw new AppError(400, 'VALIDATION', 'Unknown operator.'); args.push(operator); where.push('operator = $' + args.length); }
    const rows = (await db.query('SELECT ' + PCOLS + ' FROM telecom_products WHERE ' + where.join(' AND ') + ' ORDER BY country, operator, kind, price_toman', args)).rows;
    return { mode: mode === 'sandbox' ? 'sandbox' : 'off', salesOpen: mode === 'sandbox', products: rows.map(pview) };
  }
  async function createOrder({ customerId, idemKey, body, ctx = {} }) {
    enabled();
    const k = M.idempotencyKey(idemKey);
    if (!body || typeof body !== 'object' || Object.keys(body).some(x => !['productCode', 'msisdn', 'expectedPriceToman'].includes(x))) throw new AppError(400, 'VALIDATION', 'Invalid order.');
    const p = (await db.query('SELECT ' + PCOLS + ' FROM telecom_products WHERE code = $1', [String(body.productCode || '')])).rows[0];
    if (!p || !p.active || p.price_toman == null) throw new AppError(409, 'PRODUCT_UNAVAILABLE', 'This product is not available.');
    const msisdn = normMsisdn(body.msisdn, p.country); if (!msisdn) throw new AppError(400, 'VALIDATION', 'Enter a valid ' + (p.country === 'IR' ? 'Iranian' : 'Iraqi') + ' mobile number.', { msisdn: 'invalid' });
    const price = Number(p.price_toman);
    if (body.expectedPriceToman !== price) throw new AppError(409, 'PRICE_CHANGED', 'The price changed. Review the new price and confirm again.', { newPriceToman: price });
    const hash = crypto.createHmac('sha256', key).update(stable(['telecom-create', p.code, msisdn, price])).digest('hex'), reqKey = 'tel-' + crypto.createHash('sha256').update(customerId + '|' + k).digest('hex').slice(0, 40);
    const attempt = () => db.tx(async c => {
      const ex = (await c.query('SELECT ' + COLS + ' FROM telecom_orders WHERE customer_id = $1 AND idempotency_key = $2', [customerId, k])).rows[0];
      if (ex) { if (ex.request_hash !== hash) throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used for a different order. Use a new key.'); return { o: ex, replay: true }; }
      const w0 = await ledgerRepo.getWalletByCustomerId(c, customerId); if (!w0) throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet not found.');
      await ledgerRepo.lockWallet(c, w0.id);
      const no = orderNo();
      let o = (await c.query('INSERT INTO telecom_orders (order_no, customer_id, wallet_id, product_id, msisdn_enc, msisdn_last4, price_toman, mode, status, idempotency_key, request_hash, provider, provider_request_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING ' + COLS,
        [no, customerId, w0.id, p.id, enc(msisdn), msisdn.slice(-4), price, 'sandbox', 'funds_held', k, hash, provider.name, reqKey])).rows[0];
      const r = await ledgerIn(c).reserve({ actor: SYS, ctx, idemKey: 'tel:' + no + ':reserve', target: { customerId }, amount: price, reference: { type: 'telecom_order', id: no }, description: 'Top-up ' + no, expiresInSec: HOLD_SEC });
      o = (await c.query('UPDATE telecom_orders SET reservation_id = $2 WHERE id = $1 RETURNING ' + COLS, [o.id, r.reservation.id])).rows[0];
      await ev(c, o, 'created', null, 'funds_held', { type: 'customer', id: customerId });
      await audit(c, ctx, { type: 'customer', id: customerId }, 'telecom_order_created', o, { product: p.code, priceToman: price, msisdnLast4: msisdn.slice(-4) });
      return { o, replay: false };
    });
    let out; try { out = await attempt(); } catch (e) { if (e && e.code === '23505') out = await attempt(); else throw e; }
    if (out.replay || out.o.status !== 'funds_held') return { ...view(out.o, p), idempotentReplay: out.replay };
    return { ...view(await fulfil(out.o.id, ctx), p), idempotentReplay: false };
  }
  async function fulfil(id, ctx = {}) {
    const st = await db.tx(async c => { const o = await lock(c, id); if (!o || o.status !== 'funds_held') return { skip: o }; const u = await setStatus(c, id, 'fulfilling'); await ev(c, o, 'fulfil_started', 'funds_held', 'fulfilling', SYS); return { o: u }; });
    if (st.skip !== undefined) return st.skip;
    const p = (await db.query('SELECT code, country, operator FROM telecom_products WHERE id = $1', [st.o.product_id])).rows[0];
    const res = await callProvider(() => provider.fulfil(st.o.provider_request_key, { productCode: p.code, country: p.country, operator: p.operator, msisdn: dec(st.o.msisdn_enc) }), providerTimeoutMs);
    return applyResult(id, res, ctx, 'fulfilling');
  }
  async function applyResult(id, res, ctx, expect) {
    return db.tx(async c => {
      const o = await lock(c, id); if (!o || o.status !== expect) return o;
      if (res.outcome === 'success' && res.status !== 'not_found' && res.ref) {
        const cap = await ledgerIn(c).capture({ actor: SYS, ctx, idemKey: 'tel:' + o.order_no + ':capture', reservationId: o.reservation_id, amount: null, description: 'Top-up done ' + o.order_no });
        const u = await setStatus(c, id, 'fulfilled', { provider_ref: res.ref, capture_tx_id: cap.transaction.id });
        await ev(c, o, 'fulfilled', expect, 'fulfilled', SYS); await audit(c, ctx, SYS, 'telecom_order_fulfilled', o, { providerRef: res.ref }); await notify(c, o.customer_id, 'telecom_fulfilled', { orderNo: o.order_no });
        return u;
      }
      if (res.outcome === 'rejected' || (res.outcome === 'success' && res.status === 'not_found' && provider.capabilities.lookupAuthoritative)) {
        await ledgerIn(c).release({ actor: SYS, ctx, idemKey: 'tel:' + o.order_no + ':release', reservationId: o.reservation_id, amount: null, description: 'Top-up failed ' + o.order_no });
        const u = await setStatus(c, id, 'failed'); await ev(c, o, 'failed', expect, 'failed', SYS); await audit(c, ctx, SYS, 'telecom_order_failed', o, { reason: res.reason || res.status }); await notify(c, o.customer_id, 'telecom_failed', { orderNo: o.order_no });
        return u;
      }
      if (expect === 'fulfilling') { await extendHold(c, o.reservation_id); const u = await setStatus(c, id, 'fulfil_unknown'); await ev(c, o, 'provider_unknown', 'fulfilling', 'fulfil_unknown', SYS); return u; }
      return o;
    });
  }
  async function recover({ ctx = {}, limit = 50 } = {}) {
    const rows = (await db.query("SELECT id, provider_request_key FROM telecom_orders WHERE status = 'fulfil_unknown' OR (status = 'fulfilling' AND updated_at < now() - interval '2 minutes') ORDER BY created_at LIMIT $1", [limit])).rows, out = [];
    for (const r of rows) {
      await db.tx(async c => { const o = await lock(c, r.id); if (o && o.status === 'fulfilling') { await extendHold(c, o.reservation_id); await setStatus(c, r.id, 'fulfil_unknown'); await ev(c, o, 'provider_unknown', 'fulfilling', 'fulfil_unknown', SYS); } });
      const res = await callProvider(() => provider.lookup(r.provider_request_key), providerTimeoutMs);
      const look = res.outcome === 'success' && res.status === 'done' ? { outcome: 'success', ref: res.ref } : res;
      const o = await applyResult(r.id, look, ctx, 'fulfil_unknown'); out.push({ orderNo: o.order_no, status: o.status });
    }
    return out;
  }
  async function list(customerId) {
    return (await db.query('SELECT o.order_no, o.status, o.price_toman, o.msisdn_last4, o.created_at, ' + PCOLS.split(', ').map(x => 'p.' + x).join(', ') + ' FROM telecom_orders o JOIN telecom_products p ON p.id = o.product_id WHERE o.customer_id = $1 ORDER BY o.created_at DESC LIMIT 50', [customerId])).rows
      .map(r => view(r, r));
  }
  // ---- staff ----
  async function adminProducts() { return (await db.query('SELECT ' + PCOLS + ' FROM telecom_products ORDER BY country, operator, kind, code')).rows.map(r => ({ ...pview(r), active: r.active, updatedBy: r.updated_by, updatedAt: r.updated_at })); }
  async function adminSaveProduct(actor, b, ctx = {}) {
    const f = {}, int = (v, lo, hi) => v === null || v === undefined || v === '' ? null : (Number.isSafeInteger(v) && v >= lo && v <= hi ? v : (f.x = 1, null));
    if (!b || typeof b !== 'object') throw new AppError(400, 'VALIDATION', 'Invalid product.');
    for (const k of Object.keys(b)) if (!['code', 'country', 'operator', 'kind', 'nameAr', 'nameFa', 'nameEn', 'faceValue', 'dataMb', 'validityDays', 'priceToman', 'priceIqd', 'active'].includes(k)) f[k] = 'unknown';
    const code = String(b.code || '').trim().toLowerCase(); if (!/^[a-z0-9][a-z0-9-]{2,47}$/.test(code)) f.code = 'invalid';
    if (!OPERATORS[b.operator] || OPERATORS[b.operator] !== b.country) f.operator = 'invalid';
    if (!['topup', 'data'].includes(b.kind)) f.kind = 'invalid';
    for (const n of ['nameAr', 'nameFa', 'nameEn']) if (typeof b[n] !== 'string' || b[n].trim().length < 2 || b[n].length > 120) f[n] = 'invalid';
    const v = { face: int(b.faceValue, 1, 1e12), mb: int(b.dataMb, 1, 1e7), days: int(b.validityDays, 1, 365), toman: int(b.priceToman, 1, 100000000), iqd: int(b.priceIqd, 1, 10000000) };
    if (f.x) { delete f.x; f.numbers = 'invalid'; }
    if (b.kind === 'topup' && !v.face) f.faceValue = 'required'; if (b.kind === 'data' && (!v.mb || !v.days)) f.dataMb = 'required';
    if (typeof b.active !== 'boolean') f.active = 'invalid'; if (b.active && !v.toman) f.priceToman = 'required to activate';
    if (Object.keys(f).length) throw new AppError(400, 'VALIDATION', 'Check the product fields.', f);
    return db.tx(async c => {
      const prev = (await c.query('SELECT ' + PCOLS + ' FROM telecom_products WHERE code = $1 FOR UPDATE', [code])).rows[0];
      const r = (await c.query(`INSERT INTO telecom_products (code, country, operator, kind, name_ar, name_fa, name_en, face_value, data_mb, validity_days, price_toman, price_iqd, active, updated_by, updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, now()) ON CONFLICT (code) DO UPDATE SET country=EXCLUDED.country, operator=EXCLUDED.operator, kind=EXCLUDED.kind, name_ar=EXCLUDED.name_ar, name_fa=EXCLUDED.name_fa, name_en=EXCLUDED.name_en,
        face_value=EXCLUDED.face_value, data_mb=EXCLUDED.data_mb, validity_days=EXCLUDED.validity_days, price_toman=EXCLUDED.price_toman, price_iqd=EXCLUDED.price_iqd, active=EXCLUDED.active, updated_by=EXCLUDED.updated_by, updated_at=now() RETURNING ${PCOLS}`,
        [code, b.country, b.operator, b.kind, b.nameAr.trim(), b.nameFa.trim(), b.nameEn.trim(), b.kind === 'topup' ? v.face : null, b.kind === 'data' ? v.mb : null, b.kind === 'data' ? v.days : null, v.toman, v.iqd, b.active, actor.actorId])).rows[0];
      await writeAudit(c, { actorType: 'admin', actorId: actor.actorId, action: prev ? 'telecom_product_updated' : 'telecom_product_created', entityType: 'telecom_product', entityId: code, ipHash: ctx.ipHash || null,
        meta: { before: prev ? { priceToman: prev.price_toman == null ? null : Number(prev.price_toman), active: prev.active } : null, after: { priceToman: v.toman, active: b.active } } }, now);
      return { ...pview(r), active: r.active };
    });
  }
  async function adminList({ status, limit = 100 } = {}) {
    const args = [Math.min(200, Math.max(1, Number(limit) || 100))], where = status && /^[a-z_]{3,20}$/.test(status) ? (args.push(status), 'WHERE o.status = $2') : '';
    return (await db.query(`SELECT o.order_no, o.status, o.price_toman::text, o.msisdn_last4, o.provider, o.created_at, p.code, p.operator, p.kind, c.customer_no
      FROM telecom_orders o JOIN telecom_products p ON p.id = o.product_id JOIN customers c ON c.id = o.customer_id ${where} ORDER BY o.created_at DESC LIMIT $1`, args)).rows;   // never the full number
  }
  // Owner-only money action: refund a fulfilled order (e.g. the supplier confirmed it did not arrive). Reason required, audited.
  async function adminRefund(actor, { orderNo: no, reason }, ctx = {}) {
    if (typeof reason !== 'string' || reason.trim().length < 3 || reason.length > 300) throw new AppError(400, 'VALIDATION', 'A reason is required.', { reason: 'required' });
    return db.tx(async c => {
      const o = (await c.query('SELECT ' + COLS + ' FROM telecom_orders WHERE order_no = $1 FOR UPDATE', [no])).rows[0];
      if (!o) throw new AppError(404, 'NOT_FOUND', 'Order not found.');
      if (o.status === 'refunded') return { ...view(o), idempotentReplay: true };
      if (o.status !== 'fulfilled') throw new AppError(409, 'NOT_REFUNDABLE', 'Only a fulfilled order can be refunded.');
      const r = await ledgerIn(c).refund({ actor: SYS, ctx, idemKey: 'tel:' + o.order_no + ':refund', transactionId: o.capture_tx_id, amount: Number(o.price_toman), description: 'Top-up refund ' + o.order_no });
      const u = await setStatus(c, o.id, 'refunded', { refund_tx_id: r.transaction.id });
      await ev(c, o, 'refunded', 'fulfilled', 'refunded', { type: 'admin', id: actor.actorId }); await audit(c, ctx, { type: 'admin', id: actor.actorId }, 'telecom_order_refunded', o, { reason: reason.trim() });
      await notify(c, o.customer_id, 'telecom_refunded', { orderNo: o.order_no });
      return { ...view(u), idempotentReplay: false };
    });
  }
  return { catalogue, createOrder, fulfil, recover, list, adminProducts, adminSaveProduct, adminList, adminRefund, mode, _dec: dec };
}
module.exports = { createTelecomService, normMsisdn, OPERATORS };
