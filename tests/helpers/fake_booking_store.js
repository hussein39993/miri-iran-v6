'use strict';
// In-memory stand-in for server/booking/store.js (MOCKED tests). It works on the SAME fake transaction client as tests/helpers/fake_ledger.js, so booking rows, wallet ledger rows
// and audit rows share one transaction: a failed transaction undoes all of them together. Emulates: row locks until end of transaction, the request-key unique index
// (a second inserter waits for the first transaction), the status-guard trigger, passenger cancel-once trigger, refund cap and unique indexes.
const crypto = require('crypto');
const { canTransition } = require('../../server/booking/states');
const tick = () => new Promise(r => setImmediate(r));
class Mutex { constructor() { this.locked = false; this.q = []; } acquire() { return new Promise(res => { const go = () => { this.locked = true; res(() => { this.locked = false; const n = this.q.shift(); if (n) n(); }); }; if (!this.locked) go(); else this.q.push(go); }); } }
const pgErr = (code, constraint, message) => Object.assign(new Error(message || ('pg ' + code + ' ' + constraint)), { code, constraint });
const clone = o => (o ? JSON.parse(JSON.stringify(o), (k, v) => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v) && /(_at|At)$/.test(k) ? new Date(v) : v)) : o);

function createFakeBookingStore(F) {
  const st = { bookings: [], passengers: [], events: [], refunds: [] }, mx = new Map(), M = n => { if (!mx.has(n)) mx.set(n, new Mutex()); return mx.get(n); };
  const lockOnce = async (c, name) => { if (c.held.has(name)) return; c.held.set(name, await M(name).acquire()); };
  const D = () => new Date(F.clock.t), B = id => st.bookings.find(b => b.id === id);
  const store = {
    st,
    async insertBooking(c, b) {
      await tick(); await lockOnce(c, 'reqkey:' + b.providerRequestKey);   // like the unique index: wait for a concurrent inserter to commit or roll back
      if (st.bookings.some(x => x.provider_request_key === b.providerRequestKey)) throw pgErr('23505', 'flight_bookings_provider_request_key_key');
      if (st.bookings.some(x => x.booking_no === b.bookingNo)) throw pgErr('23505', 'flight_bookings_booking_no_key');
      const row = { id: b.id, booking_no: b.bookingNo, customer_id: b.customerId, wallet_id: b.walletId, status: b.status, mode: b.mode, fare_toman: b.fareToman, platform_fee_toman: b.platformFeeToman, total_toman: b.totalToman, price_snapshot: clone(b.priceSnapshot), fee_policy: clone(b.feePolicy), provider: b.provider, provider_ref: null, provider_request_key: b.providerRequestKey, reservation_id: null, capture_tx_id: null, hold_expires_at: null, submit_started_at: null, version: 0, created_at: D(), updated_at: D() };
      st.bookings.push(row); c.undo.push(() => { st.bookings.splice(st.bookings.indexOf(row), 1); }); return clone(row);
    },
    async lock(c, id) { await tick(); await lockOnce(c, 'booking:' + id); await tick(); return clone(B(id)) || null; },
    async get(c, id) { await tick(); return clone(B(id)) || null; },
    async byNoForCustomer(c, customerId, no) { await tick(); return clone(st.bookings.find(b => b.customer_id === customerId && b.booking_no === no)) || null; },
    async listForCustomer(c, customerId, limit) { await tick(); return st.bookings.filter(b => b.customer_id === customerId).slice().reverse().slice(0, limit).map(clone); },
    async byRequestKey(c, key) { await tick(); return clone(st.bookings.find(b => b.provider_request_key === key)) || null; },
    async setStatus(c, id, to, patch = {}) {
      await tick(); const b = B(id), before = clone(b);
      if (to !== b.status && !canTransition(b.status, to)) throw pgErr('P0001', '', 'illegal booking status change ' + b.status + ' -> ' + to);
      const next = { ...b, ...patch, status: to, version: b.version + 1, updated_at: D() };
      if (['ticketed', 'completed'].includes(to) && !next.capture_tx_id) throw pgErr('23514', 'booking_ticketed_needs_capture');
      Object.assign(b, next); c.undo.push(() => { Object.assign(b, before); }); return clone(b);
    },
    async addEvent(c, bookingId, ev, from, to) { await tick(); const e = { booking_id: bookingId, kind: ev.kind, from_status: from || null, to_status: to || null, actor_type: (ev.actor && ev.actor.type) || 'system', detail: clone(ev.detail || {}), at: D() }; st.events.push(e); c.undo.push(() => { st.events.splice(st.events.indexOf(e), 1); }); },
    async addPassengers(c, rows) { await tick(); for (const p of rows) { const r = { id: p.id, booking_id: p.bookingId, position: p.position, first_name: p.firstName, last_name: p.lastName, birth_date: p.birthDate, document_enc: p.documentEnc, document_last3: p.documentLast3, document_expiry: p.documentExpiry, fare_toman: p.fareToman, cancelled_at: null, refund_id: null }; st.passengers.push(r); c.undo.push(() => { st.passengers.splice(st.passengers.indexOf(r), 1); }); } },
    async passengers(c, bookingId) { await tick(); return st.passengers.filter(p => p.booking_id === bookingId).sort((a, b) => a.position - b.position).map(p => { const { document_enc, ...rest } = p; return clone(rest); }); },
    async cancelPassengers(c, bookingId, ids, refundId) { await tick(); let n = 0; for (const p of st.passengers) if (p.booking_id === bookingId && ids.includes(p.id) && !p.cancelled_at) { const before = { cancelled_at: p.cancelled_at, refund_id: p.refund_id }; p.cancelled_at = D(); p.refund_id = refundId || null; n++; c.undo.push(() => { Object.assign(p, before); }); } return n; },
    async refundsAgg(c, bookingId) { await tick(); const rs = st.refunds.filter(r => r.booking_id === bookingId); return { sum: rs.reduce((a, r) => a + r.refund_toman, 0), max: rs.reduce((a, r) => Math.max(a, r.sequence), 0) }; },
    async refundByKey(c, key) { await tick(); return clone(st.refunds.find(r => r.idempotency_key === key)) || null; },
    async insertRefund(c, r) {
      await tick(); if (st.refunds.some(x => x.idempotency_key === r.idempotencyKey)) throw pgErr('23505', 'booking_refunds_idempotency_key_key'); if (st.refunds.some(x => x.booking_id === r.bookingId && x.sequence === r.sequence)) throw pgErr('23505', 'booking_refund_seq_uq');
      const b = B(r.bookingId), sum = st.refunds.filter(x => x.booking_id === r.bookingId).reduce((a, x) => a + x.refund_toman, 0); if (sum + r.refundToman > b.total_toman) throw pgErr('P0001', '', 'refunds exceed the charged amount');
      const row = { id: r.id, booking_id: r.bookingId, sequence: r.sequence, kind: r.kind, passenger_ids: clone(r.passengerIds), gross_toman: r.grossToman, airline_fee_toman: r.airlineFeeToman, platform_fee_toman: r.platformFeeToman, refund_toman: r.refundToman, refund_tx_id: r.refundTxId || null, idempotency_key: r.idempotencyKey };
      st.refunds.push(row); c.undo.push(() => { st.refunds.splice(st.refunds.indexOf(row), 1); }); return clone(row);
    },
    async extendReservation(c, reservationId, ms) { await tick(); const r = F.st.reservations.find(x => x.id === reservationId); if (r && r.status === 'active') { const before = r.expiresAt; r.expiresAt = new Date(Math.max(+r.expiresAt || 0, F.clock.t + ms)); c.undo.push(() => { r.expiresAt = before; }); } },
    async listByStatus(c, statuses, olderThanMs, limit) { await tick(); return st.bookings.filter(b => statuses.includes(b.status) && +b.updated_at <= F.clock.t - olderThanMs).slice(0, limit).map(clone); },
    async events(c, bookingId) { await tick(); return st.events.filter(e => e.booking_id === bookingId).map(clone); }
  };
  return store;
}
module.exports = { createFakeBookingStore };
