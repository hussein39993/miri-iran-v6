'use strict';
// Deterministic in-memory provider for Stage 3C (SANDBOX). It is NOT Charter724 and makes no network call. It can behave like a perfect provider or like a bad one,
// so the booking logic is proven against timeouts, late successes, duplicate deliveries and providers without idempotency.
const { ProviderPort } = require('./provider-port');
const DEFAULT_OFFERS = {
  'MOCK-BGW-IKA-1': { farePerPassengerToman: 4200000, departureAt: '2027-03-10T06:30:00Z', international: true, cancellationRules: [{ minHoursBefore: 72, percentBps: 1000 }, { minHoursBefore: 24, percentBps: 5000 }, { minHoursBefore: 0, percentBps: 10000 }] },
  'MOCK-NJF-MHD-1': { farePerPassengerToman: 3100000, departureAt: '2027-03-12T09:00:00Z', international: true, cancellationRules: [{ minHoursBefore: 48, percentBps: 2000 }, { minHoursBefore: 0, percentBps: 10000 }] }
};
class MockProvider extends ProviderPort {
  // opts: scripts { [requestKey]: { reserve, ticket, cancel } }, defaults, idempotent (same key twice -> same booking), lookupAuthoritative, assisted
  constructor(opts = {}) {
    super(); this.o = Object.assign({ idempotent: true, lookupAuthoritative: true, assisted: false, defaults: {}, scripts: {} }, opts);
    this.bookings = new Map(); this.calls = []; this.duplicateCreates = 0; this.seq = 0; this.eventSeq = 0;
    // Unique per instance: a restarted sandbox server (or a second instance) must never reuse a reference already stored in flight_bookings.
    this.instanceTag = opts.instanceTag || require('crypto').randomBytes(4).toString('hex');
  }
  get name() { return 'mock'; }
  get capabilities() { return { quote: true, reserve: !this.o.assisted, ticket: !this.o.assisted, cancel: !this.o.assisted, lookup: true, lookupAuthoritative: this.o.lookupAuthoritative, callbacks: false, idempotentRequestKey: this.o.idempotent, requiresHumanStep: this.o.assisted }; }
  _s(key, op) { return (this.o.scripts[key] || {})[op] || this.o.defaults[op] || 'success'; }
  _create(key, status) { const b = { key, ref: 'MOCK-' + this.instanceTag + '-' + String(++this.seq).padStart(6, '0'), status, cancelledPassengers: [] }; this.bookings.set(key + (this.bookings.has(key) ? '#' + (++this.duplicateCreates) : ''), b); return b; }
  // Sandbox catalogue: FICTIONAL offers, never shown as real prices. Tests / env can replace it with opts.offers.
  async quote(offerId) {
    this.calls.push(['quote', offerId]); const o = (this.o.offers || DEFAULT_OFFERS)[offerId];
    return o ? { outcome: 'success', offerId, fictional: true, ...o } : { outcome: 'failure', code: 'NOT_FOUND' };
  }
  async reserve(key, req) {
    this.calls.push(['reserve', key]);
    if (this.o.assisted) return { outcome: 'pending_operator' };
    if (this.o.idempotent && this.bookings.has(key)) return { outcome: 'success', providerRef: this.bookings.get(key).ref, repeated: true };
    const s = this._s(key, 'reserve');
    if (s === 'reject') return { outcome: 'failure', code: 'SOLD_OUT' };
    if (s === 'timeout') { const e = new Error('socket timeout'); e.code = 'ETIMEDOUT'; throw e; }                 // provider did NOT create anything
    if (s === 'late_success') { this._create(key, 'reserved'); const e = new Error('socket reset'); e.code = 'ECONNRESET'; throw e; }   // provider DID create it, we never saw the answer
    if (s === 'garbage') return { weird: true };
    return { outcome: 'success', providerRef: this._create(key, 'reserved').ref };
  }
  async ticket(key) {
    this.calls.push(['ticket', key]); const b = this.bookings.get(key); if (!b) return { outcome: 'failure', code: 'NOT_FOUND' };
    const s = this._s(key, 'ticket'); if (s === 'reject') return { outcome: 'failure', code: 'TICKETING_REFUSED' };
    if (s === 'timeout') { const e = new Error('timeout'); e.code = 'ETIMEDOUT'; throw e; }
    if (s === 'late_success') { b.status = 'ticketed'; const e = new Error('reset'); e.code = 'ECONNRESET'; throw e; }
    b.status = 'ticketed'; return { outcome: 'success', ticketNo: 'TKT-' + b.ref };
  }
  async cancel(key, passengerIds, opts = {}) {
    this.calls.push(['cancel', key, passengerIds]); const b = this.bookings.get(key); if (!b) return { outcome: 'failure', code: 'NOT_FOUND' };
    const s = this._s(key, 'cancel'); if (s === 'reject') return { outcome: 'failure', code: 'NOT_CANCELLABLE' };
    if (s === 'timeout') { const e = new Error('timeout'); e.code = 'ETIMEDOUT'; throw e; }
    const fresh = passengerIds.filter(p => !b.cancelledPassengers.includes(p)); b.cancelledPassengers.push(...fresh);
    if (s === 'late_success') { const e = new Error('reset'); e.code = 'ECONNRESET'; throw e; }
    return { outcome: 'success', cancelledPassengerIds: fresh, providerFeeToman: opts.feeToman || 0 };
  }
  async lookup(key) {
    this.calls.push(['lookup', key]); const b = this.bookings.get(key);
    return b ? { outcome: 'success', status: b.status, providerRef: b.ref, cancelledPassengerIds: b.cancelledPassengers.slice() } : { outcome: 'success', status: 'not_found' };
  }
  // callbacks (the mock can deliver the same event twice, like real providers do)
  event(key, type, { repeat = false } = {}) { const n = repeat ? this.eventSeq : ++this.eventSeq; return { provider: 'mock', eventKey: key + ':' + type + ':' + n, bookingKey: key, type }; }
}
module.exports = { MockProvider };
