'use strict';
// R7.0 assisted taxi requests (no payment). Distance = great-circle x 1.3 road factor; estimate from per-city tariffs (indicative only).
const crypto = require('crypto');
const { AppError } = require('../errors');
const { writeAudit } = require('../customers/audit');
const { notify } = require('../notify');
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', reqNo = () => 'TX-' + Array.from(crypto.randomBytes(8)).map(b => ALPHA[b % 32]).join('');
const CITIES = ['tehran', 'mashhad', 'qom', 'isfahan', 'shiraz', 'tabriz', 'karbala', 'najaf', 'baghdad', 'other'];
const IRAQ = new Set(['karbala', 'najaf', 'baghdad']);
// indicative tariffs in toman: base + per km, by vehicle (Iraqi cities converted at the platform rate by the client display only)
const TARIFF = { eco: [40000, 18000], comfort: [60000, 26000], van: [90000, 34000] };
const FLOW = { new: ['assigned', 'declined', 'cancelled'], assigned: ['completed', 'cancelled'], completed: [], cancelled: [], declined: [] };
const COLS = 'id, request_no, customer_id, city, pickup_lat, pickup_lon, pickup_label, dest_lat, dest_lon, dest_label, pickup_at, passengers, vehicle, phone_last4, distance_km, estimate_toman, customer_note, status, driver_note, handled_by, created_at, updated_at';
function km(a, b) { const R = 6371, r = x => x * Math.PI / 180, dLa = r(b.lat - a.lat), dLo = r(b.lon - a.lon), h = Math.sin(dLa / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); }
function estimate(distanceKm, vehicle) { const [b, p] = TARIFF[vehicle]; return Math.round((b + p * distanceKm) / 1000) * 1000; }
function createTaxiService({ db, pepper, now = () => new Date() }) {
  if (!pepper || String(pepper).length < 32) throw new Error('SESSION_PEPPER (32+ characters) is required.');
  const key = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(String(pepper)), Buffer.from('miri-taxi'), Buffer.from('phone-v1'), 32));
  const enc = s => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv), ct = Buffer.concat([c.update(s, 'utf8'), c.final()]); return 'v1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64'); };
  const dec = s => { const b = Buffer.from(String(s).slice(3), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); };
  const view = r => ({ requestNo: r.request_no, city: r.city, pickup: { lat: Number(r.pickup_lat), lon: Number(r.pickup_lon), label: r.pickup_label }, dest: { lat: Number(r.dest_lat), lon: Number(r.dest_lon), label: r.dest_label },
    pickupAt: r.pickup_at, passengers: r.passengers, vehicle: r.vehicle, distanceKm: Number(r.distance_km), estimateToman: r.estimate_toman == null ? null : Number(r.estimate_toman), status: r.status, driverNote: r.driver_note || null,
    phoneLast4: r.phone_last4, payment: 'to_driver', mode: 'assisted', createdAt: r.created_at });
  function validate(b) {
    const f = {}, pt = (v, n) => { if (!v || typeof v !== 'object' || !Number.isFinite(v.lat) || !Number.isFinite(v.lon) || v.lat < 24 || v.lat > 40 || v.lon < 38 || v.lon > 64) f[n] = 'outside Iran/Iraq'; else if (typeof v.label !== 'string' || v.label.trim().length < 2 || v.label.length > 200) f[n + '.label'] = 'invalid'; };
    if (!b || typeof b !== 'object') throw new AppError(400, 'VALIDATION', 'Invalid request.');
    for (const k of Object.keys(b)) if (!['city', 'pickup', 'dest', 'pickupAt', 'passengers', 'vehicle', 'phone', 'note'].includes(k)) f[k] = 'unknown';
    if (!CITIES.includes(b.city)) f.city = 'invalid'; pt(b.pickup, 'pickup'); pt(b.dest, 'dest');
    if (!Number.isInteger(b.passengers) || b.passengers < 1 || b.passengers > 8) f.passengers = '1..8';
    if (!TARIFF[b.vehicle]) f.vehicle = 'invalid';
    if (b.vehicle !== 'van' && b.passengers > 4) f.passengers = 'more than 4 passengers need a van';
    let at = null; if (b.pickupAt !== undefined && b.pickupAt !== null && b.pickupAt !== '') { const t = Date.parse(b.pickupAt); if (!Number.isFinite(t) || t < now().getTime() - 60000 || t > now().getTime() + 30 * 86400000) f.pickupAt = 'within 30 days'; else at = new Date(t); }
    const ph = String(b.phone || '').replace(/[\s()-]/g, ''); if (!/^\+?[0-9]{8,15}$/.test(ph)) f.phone = 'invalid';
    if (b.note !== undefined && b.note !== null && (typeof b.note !== 'string' || b.note.length > 500)) f.note = 'max 500';
    if (Object.keys(f).length) throw new AppError(400, 'VALIDATION', 'Check the highlighted fields.', f);
    const d = km(b.pickup, b.dest) * 1.3; if (d < 0.3) throw new AppError(400, 'VALIDATION', 'Pickup and destination are the same place.', { dest: 'too close' });
    if (d > 600) throw new AppError(400, 'VALIDATION', 'This trip is too long for a taxi.', { dest: 'too far' });
    return { ...b, phone: ph, pickupAt: at, distanceKm: Math.round(d * 100) / 100 };
  }
  async function quote(b) { const v = validate({ phone: '00000000', ...b }); return { distanceKm: v.distanceKm, estimateToman: IRAQ.has(v.city) ? null : estimate(v.distanceKm, v.vehicle), currency: 'IRT', indicative: true, payment: 'to_driver' }; }
  async function create(customerId, idemKey, b, ctx = {}) {
    if (typeof idemKey !== 'string' || !/^[A-Za-z0-9._:-]{8,100}$/.test(idemKey)) throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header required.');
    const v = validate(b);
    return db.tx(async c => {
      const ex = (await c.query('SELECT ' + COLS + ' FROM taxi_requests WHERE customer_id = $1 AND idempotency_key = $2', [customerId, idemKey])).rows[0];
      if (ex) return { ...view(ex), idempotentReplay: true };
      const r = (await c.query(`INSERT INTO taxi_requests (request_no, customer_id, city, pickup_lat, pickup_lon, pickup_label, dest_lat, dest_lon, dest_label, pickup_at, passengers, vehicle, phone_enc, phone_last4, distance_km, estimate_toman, customer_note, idempotency_key)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING ${COLS}`, [reqNo(), customerId, v.city, v.pickup.lat, v.pickup.lon, v.pickup.label.trim(), v.dest.lat, v.dest.lon, v.dest.label.trim(), v.pickupAt, v.passengers, v.vehicle,
        enc(v.phone), v.phone.slice(-4), v.distanceKm, IRAQ.has(v.city) ? null : estimate(v.distanceKm, v.vehicle), v.note ? v.note.trim() : null, idemKey])).rows[0];
      await writeAudit(c, { actorType: 'customer', actorId: customerId, action: 'taxi_request_created', entityType: 'taxi_request', entityId: r.request_no, ipHash: ctx.ipHash || null, meta: { city: v.city, vehicle: v.vehicle } }, now);
      await notify(c, customerId, 'taxi_request_received', { requestNo: r.request_no });
      return { ...view(r), idempotentReplay: false };
    });
  }
  async function mine(customerId) { return (await db.query('SELECT ' + COLS + ' FROM taxi_requests WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 50', [customerId])).rows.map(view); }
  async function cancelOwn(customerId, no) {
    return db.tx(async c => { const r = (await c.query('SELECT ' + COLS + ' FROM taxi_requests WHERE customer_id = $1 AND request_no = $2 FOR UPDATE', [customerId, no])).rows[0];
      if (!r) throw new AppError(404, 'NOT_FOUND', 'Request not found.'); if (!FLOW[r.status].includes('cancelled')) throw new AppError(409, 'NOT_CANCELLABLE', 'This request can no longer be cancelled.');
      const u = (await c.query("UPDATE taxi_requests SET status = 'cancelled', updated_at = now() WHERE id = $1 RETURNING " + COLS, [r.id])).rows[0];
      await writeAudit(c, { actorType: 'customer', actorId: customerId, action: 'taxi_request_cancelled', entityType: 'taxi_request', entityId: no, meta: {} }, now); return view(u); });
  }
  async function adminList({ status } = {}) {
    const args = [], w = status && FLOW[status] ? (args.push(status), 'WHERE t.status = $1') : '';
    return (await db.query(`SELECT t.request_no, t.city, t.pickup_label, t.dest_label, t.pickup_at, t.passengers, t.vehicle, t.phone_enc, t.distance_km::text, t.estimate_toman::text, t.customer_note, t.status, t.driver_note, t.handled_by, t.created_at, c.customer_no, c.full_name
      FROM taxi_requests t JOIN customers c ON c.id = t.customer_id ${w} ORDER BY t.created_at DESC LIMIT 200`, args)).rows.map(r => { const { phone_enc, ...rest } = r; return { ...rest, phone: dec(phone_enc) }; });   // staff need the phone to arrange the ride
  }
  async function setStatus(actor, b, ctx = {}) {
    if (!b || typeof b.requestNo !== 'string' || !FLOW[b.status]) throw new AppError(400, 'VALIDATION', 'Invalid status.');
    if (b.driverNote !== undefined && b.driverNote !== null && (typeof b.driverNote !== 'string' || b.driverNote.length > 500)) throw new AppError(400, 'VALIDATION', 'Note too long.');
    return db.tx(async c => {
      const r = (await c.query('SELECT ' + COLS + ' FROM taxi_requests WHERE request_no = $1 FOR UPDATE', [b.requestNo])).rows[0];
      if (!r) throw new AppError(404, 'NOT_FOUND', 'Request not found.');
      if (!FLOW[r.status].includes(b.status)) throw new AppError(409, 'INVALID_TRANSITION', 'Cannot change ' + r.status + ' to ' + b.status + '.');
      const u = (await c.query('UPDATE taxi_requests SET status = $2, driver_note = COALESCE($3, driver_note), handled_by = $4, updated_at = now() WHERE id = $1 RETURNING ' + COLS, [r.id, b.status, b.driverNote || null, actor.actorId])).rows[0];
      await writeAudit(c, { actorType: 'admin', actorId: actor.actorId, action: 'taxi_request_status', entityType: 'taxi_request', entityId: r.request_no, ipHash: ctx.ipHash || null, meta: { from: r.status, to: b.status } }, now);
      await notify(c, r.customer_id, 'taxi_request_status', { requestNo: r.request_no, status: b.status });
      return view(u);
    });
  }
  return { quote, create, mine, cancelOwn, adminList, setStatus };
}
module.exports = { createTaxiService, km, estimate, CITIES };
