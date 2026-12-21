'use strict';
// PostgreSQL storage for the booking SERVICE (milestone 2). Every function takes the transaction client `c`, so a booking change, the wallet movement and the audit row
// can be written in ONE transaction. No function here opens its own transaction or calls a provider. (Real SQL: proven by tests/live/test_booking_m2_live.js - NOT RUN by the author.)
const { COLS } = require('./repo');
const PATCHABLE = new Set(['provider_ref', 'capture_tx_id', 'hold_expires_at', 'submit_started_at', 'reservation_id', 'price_confirmed_toman']);
const PCOLS = 'id, booking_id, position, first_name, last_name, birth_date::text AS birth_date, document_last3, document_expiry::text AS document_expiry, fare_toman, cancelled_at, refund_id';
const store = {
  async insertBooking(c, b) {
    return (await c.query('INSERT INTO flight_bookings (id, booking_no, customer_id, wallet_id, status, mode, fare_toman, platform_fee_toman, total_toman, price_snapshot, fee_policy, provider, provider_request_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING ' + COLS,
      [b.id, b.bookingNo, b.customerId, b.walletId, b.status, b.mode, b.fareToman, b.platformFeeToman, b.totalToman, JSON.stringify(b.priceSnapshot), JSON.stringify(b.feePolicy), b.provider, b.providerRequestKey])).rows[0];
  },
  async lock(c, id) { return (await c.query('SELECT ' + COLS + ' FROM flight_bookings WHERE id = $1 FOR UPDATE', [id])).rows[0] || null; },
  async get(c, id) { return (await c.query('SELECT ' + COLS + ' FROM flight_bookings WHERE id = $1', [id])).rows[0] || null; },
  async byNoForCustomer(c, customerId, no) { return (await c.query('SELECT ' + COLS + ' FROM flight_bookings WHERE customer_id = $1 AND booking_no = $2', [customerId, no])).rows[0] || null; },   // ownership is part of the query
  async listForCustomer(c, customerId, limit) { return (await c.query('SELECT ' + COLS + ' FROM flight_bookings WHERE customer_id = $1 ORDER BY created_at DESC LIMIT $2', [customerId, limit])).rows; },
  async byRequestKey(c, key) { return (await c.query('SELECT ' + COLS + ' FROM flight_bookings WHERE provider_request_key = $1', [key])).rows[0] || null; },
  async setStatus(c, id, to, patch = {}) {
    const sets = ['status = $2', 'version = version + 1', 'updated_at = now()'], vals = [id, to];
    for (const [k, v] of Object.entries(patch)) { if (!PATCHABLE.has(k)) throw new Error('BAD_PATCH ' + k); vals.push(v); sets.push(k + ' = $' + vals.length); }
    return (await c.query('UPDATE flight_bookings SET ' + sets.join(', ') + ' WHERE id = $1 RETURNING ' + COLS, vals)).rows[0];
  },
  async addEvent(c, bookingId, ev, from, to) {
    await c.query('INSERT INTO booking_events (booking_id, kind, from_status, to_status, actor_type, actor_id, detail) VALUES ($1,$2,$3,$4,$5,$6,$7)', [bookingId, ev.kind, from || null, to || null, (ev.actor && ev.actor.type) || 'system', (ev.actor && ev.actor.id) || null, JSON.stringify(ev.detail || {})]);
  },
  async addPassengers(c, rows) { for (const p of rows) await c.query('INSERT INTO booking_passengers (id, booking_id, position, first_name, last_name, birth_date, document_enc, document_last3, document_expiry, fare_toman) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [p.id, p.bookingId, p.position, p.firstName, p.lastName, p.birthDate, p.documentEnc, p.documentLast3, p.documentExpiry, p.fareToman]); },
  // R6.7: provider data (Snapp Trip). Needs migration 0010; only used by providers that ask for it (capabilities.needsBookingContext).
  async setProviderProfile(c, passengerId, enc) { await c.query('UPDATE booking_passengers SET provider_profile_enc = $2 WHERE id = $1', [passengerId, enc]); },
  async providerPassengers(c, bookingId) { return (await c.query('SELECT id, first_name, last_name, birth_date::text AS birth_date, document_enc, document_expiry::text AS document_expiry, provider_profile_enc, cancelled_at FROM booking_passengers WHERE booking_id = $1 ORDER BY position', [bookingId])).rows; },
  async customerEmail(c, customerId) { const r = await c.query('SELECT email FROM customers WHERE id = $1', [customerId]); return r.rows[0] ? r.rows[0].email : null; },
  async passengers(c, bookingId) { return (await c.query('SELECT ' + PCOLS + ' FROM booking_passengers WHERE booking_id = $1 ORDER BY position', [bookingId])).rows; },
  async cancelPassengers(c, bookingId, ids, refundId) { return (await c.query('UPDATE booking_passengers SET cancelled_at = now(), refund_id = $3 WHERE booking_id = $1 AND id = ANY($2::uuid[]) AND cancelled_at IS NULL', [bookingId, ids, refundId || null])).rowCount; },
  async refundsAgg(c, bookingId) { const r = (await c.query('SELECT COALESCE(sum(refund_toman), 0)::bigint AS s, COALESCE(max(sequence), 0)::int AS m FROM booking_refunds WHERE booking_id = $1', [bookingId])).rows[0]; return { sum: Number(r.s), max: r.m }; },
  async refundByKey(c, key) { return (await c.query('SELECT id, booking_id, sequence, kind, passenger_ids, gross_toman, airline_fee_toman, platform_fee_toman, refund_toman, refund_tx_id, idempotency_key FROM booking_refunds WHERE idempotency_key = $1', [key])).rows[0] || null; },
  async insertRefund(c, r) { return (await c.query('INSERT INTO booking_refunds (id, booking_id, sequence, kind, passenger_ids, gross_toman, airline_fee_toman, platform_fee_toman, refund_toman, refund_tx_id, idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id, booking_id, sequence, kind, passenger_ids, gross_toman, airline_fee_toman, platform_fee_toman, refund_toman, refund_tx_id, idempotency_key',
    [r.id, r.bookingId, r.sequence, r.kind, JSON.stringify(r.passengerIds), r.grossToman, r.airlineFeeToman, r.platformFeeToman, r.refundToman, r.refundTxId || null, r.idempotencyKey])).rows[0]; },
  // only gives the reservation a LATER expiry; the money stays in the reserved bucket
  async extendReservation(c, reservationId, ms) { await c.query("UPDATE wallet_reservations SET expires_at = GREATEST(COALESCE(expires_at, now()), now() + ($2::bigint * interval '1 millisecond')), updated_at = now() WHERE id = $1 AND status = 'active'", [reservationId, ms]); },
  async listByStatus(c, statuses, olderThanMs, limit) { return (await c.query("SELECT " + COLS + " FROM flight_bookings WHERE status = ANY($1::text[]) AND updated_at <= now() - ($2::bigint * interval '1 millisecond') ORDER BY updated_at LIMIT $3", [statuses, olderThanMs, limit])).rows; },
  async ticketNo(c, bookingId) { const r = await c.query("SELECT detail->>'ticketNo' AS t FROM booking_events WHERE booking_id = $1 AND kind = 'ticketed' ORDER BY id DESC LIMIT 1", [bookingId]); return r.rows[0] ? r.rows[0].t : null; },   // R6.8: shown to the customer
  async events(c, bookingId) { return (await c.query('SELECT at, kind, from_status, to_status, actor_type, detail FROM booking_events WHERE booking_id = $1 ORDER BY id', [bookingId])).rows; }
};
module.exports = { store };
