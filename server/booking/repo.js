'use strict';
// PostgreSQL access for bookings (Stage 3C milestone 1, SANDBOX). Every function is ONE short transaction; no provider call ever happens inside it.
// Real-database behaviour is proven by tests/live/test_booking_live.js (it has to be run on a real PostgreSQL: it was NOT run when this file was written).
const { canTransition } = require('./states');
const COLS = 'id, booking_no, customer_id, wallet_id, status, mode, fare_toman, platform_fee_toman, total_toman, price_snapshot, fee_policy, price_confirmed_toman, provider, provider_ref, provider_request_key, reservation_id, capture_tx_id, hold_expires_at, submit_started_at, version, created_at, updated_at';
const PATCHABLE = new Set(['provider_ref', 'capture_tx_id', 'hold_expires_at', 'submit_started_at', 'reservation_id', 'price_confirmed_toman']);
const err = (code, msg) => { const e = new Error(msg || code); e.code = code; return e; };

const insertEvent = (c, bookingId, ev, from, to) => c.query('INSERT INTO booking_events (booking_id, kind, from_status, to_status, actor_type, actor_id, detail) VALUES ($1, $2, $3, $4, $5, $6, $7)',
  [bookingId, ev.kind, from, to, (ev.actor && ev.actor.type) || 'system', (ev.actor && ev.actor.id) || null, JSON.stringify(ev.detail || {})]);

const repo = {
  async insert(db, b) {
    return db.tx(async c => {
      const r = await c.query('INSERT INTO flight_bookings (id, booking_no, customer_id, wallet_id, status, mode, fare_toman, platform_fee_toman, total_toman, price_snapshot, fee_policy, price_confirmed_toman, provider, provider_request_key, reservation_id, hold_expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING ' + COLS,
        [b.id, b.bookingNo, b.customerId, b.walletId, b.status || 'created', b.mode || 'mock', b.fareToman, b.platformFeeToman || 0, b.totalToman, JSON.stringify(b.priceSnapshot || {}), JSON.stringify(b.feePolicy || {}), b.priceConfirmedToman == null ? null : b.priceConfirmedToman, b.provider || 'mock', b.providerRequestKey, b.reservationId || null, b.holdExpiresAt || null]);
      await insertEvent(c, b.id, { kind: 'created', actor: b.actor }, null, r.rows[0].status);
      return r.rows[0];
    });
  },
  async get(db, id) { return (await db.query('SELECT ' + COLS + ' FROM flight_bookings WHERE id = $1', [id])).rows[0] || null; },
  // Atomic compare-and-set. `ledger(client, booking)` (milestone 2) runs in the SAME transaction, so money and status can never disagree.
  async casStatus(db, id, from, to, { patch = {}, event = { kind: 'status_changed' }, ledger } = {}) {
    for (const f of from) if (!canTransition(f, to)) throw err('ILLEGAL_TRANSITION', f + ' -> ' + to);
    return db.tx(async c => {
      const cur = (await c.query('SELECT ' + COLS + ' FROM flight_bookings WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!cur || !from.includes(cur.status)) return null;
      if (ledger) await ledger(c, cur);
      const sets = ['status = $2', 'version = version + 1', 'updated_at = now()'], vals = [id, to];
      for (const [k, v] of Object.entries(patch)) { if (!PATCHABLE.has(k)) throw err('BAD_PATCH', k); vals.push(v); sets.push(k + ' = $' + vals.length); }
      const r = await c.query('UPDATE flight_bookings SET ' + sets.join(', ') + ' WHERE id = $1 RETURNING ' + COLS, vals);
      await insertEvent(c, id, event, cur.status, to);
      return r.rows[0];
    });
  },
  // Status change + hold extension in ONE transaction. The reservation row is only given a LATER expiry: funds stay in the reserved bucket the whole time.
  async markUnknown(db, id, from, to, { event, holdMs }) {
    return db.tx(async c => {
      const cur = (await c.query('SELECT ' + COLS + ' FROM flight_bookings WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!cur || !from.includes(cur.status)) return null;
      if (cur.reservation_id) await c.query("UPDATE wallet_reservations SET expires_at = GREATEST(COALESCE(expires_at, now()), now() + ($2::bigint * interval '1 millisecond')), updated_at = now() WHERE id = $1 AND status = 'active'", [cur.reservation_id, holdMs]);
      const r = await c.query("UPDATE flight_bookings SET status = $2, version = version + 1, updated_at = now(), hold_expires_at = now() + ($3::bigint * interval '1 millisecond') WHERE id = $1 RETURNING " + COLS, [id, to, holdMs]);
      await insertEvent(c, id, event, cur.status, to);
      return r.rows[0];
    });
  },
  // Refund row with a concurrency-safe cap: the booking row is locked, so concurrent refunds are checked one after another.
  async recordRefund(db, { id, bookingId, kind, passengerIds, grossToman, airlineFeeToman, platformFeeToman, refundToman, idempotencyKey, refundTxId, actor }) {
    return db.tx(async c => {
      const b = (await c.query('SELECT id, total_toman FROM flight_bookings WHERE id = $1 FOR UPDATE', [bookingId])).rows[0]; if (!b) throw err('NOT_FOUND');
      const dup = (await c.query('SELECT * FROM booking_refunds WHERE idempotency_key = $1', [idempotencyKey])).rows[0]; if (dup) return { refund: dup, repeated: true };
      const agg = (await c.query('SELECT COALESCE(sum(refund_toman), 0)::bigint AS s, COALESCE(max(sequence), 0)::int AS m FROM booking_refunds WHERE booking_id = $1', [bookingId])).rows[0];
      if (Number(agg.s) + refundToman > Number(b.total_toman)) throw err('REFUND_EXCEEDS_CHARGE', 'refunds would exceed the charged amount');
      const r = await c.query('INSERT INTO booking_refunds (id, booking_id, sequence, kind, passenger_ids, gross_toman, airline_fee_toman, platform_fee_toman, refund_toman, refund_tx_id, idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *',
        [id, bookingId, agg.m + 1, kind, JSON.stringify(passengerIds || []), grossToman, airlineFeeToman, platformFeeToman, refundToman, refundTxId || null, idempotencyKey]);
      await insertEvent(c, bookingId, { kind: 'refund_recorded', actor, detail: { refundToman, sequence: agg.m + 1 } }, null, null);
      return { refund: r.rows[0], repeated: false };
    });
  },
  async insertInbox(db, e) {
    const r = await db.query('INSERT INTO provider_inbox (provider, event_key, booking_id, signature_ok, payload_hash) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (provider, event_key) DO NOTHING RETURNING id', [e.provider, e.eventKey, e.bookingId || null, !!e.signatureOk, e.payloadHash || '']);
    return r.rowCount === 1;
  },
  async listByStatus(db, statuses, { olderThanMs = 0, limit = 100 } = {}) {
    return (await db.query("SELECT " + COLS + " FROM flight_bookings WHERE status = ANY($1::text[]) AND updated_at <= now() - ($2::bigint * interval '1 millisecond') ORDER BY updated_at LIMIT $3", [statuses, olderThanMs, limit])).rows;
  },
  async events(db, id) { return (await db.query('SELECT id, at, kind, from_status, to_status, actor_type, detail FROM booking_events WHERE booking_id = $1 ORDER BY id', [id])).rows; }
};
// bind a database handle: bound(db).casStatus(id, ...) -> same contract as the in-memory repo used by the mocked tests
const bind = db => Object.fromEntries(Object.entries(repo).map(([k, f]) => [k, (...a) => f(db, ...a)]));
module.exports = { repo, bind, COLS };
