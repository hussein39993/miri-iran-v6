'use strict';
// R7.0 taxi provider port (Snapp taxi or another licensed ride provider). Taxi runs today in ASSISTED mode (server/taxi: the customer's request
// reaches staff, no money). A real adapter implements this contract; nothing else changes in the request flow, the admin panel or the UI.
//   estimate({ from:{lat,lng}, to:{lat,lng}, when })           -> { outcome:'success', priceToman, etaMinutes, quoteId } | { outcome:'failure', reason }
//   requestRide(requestKey, { quoteId, from, to, phone, note })  -> { outcome:'success', rideRef } | { outcome:'failure', reason } | { outcome:'unknown' }
//   status(requestKey | rideRef)                                 -> { outcome:'success', status:'searching'|'assigned'|'arrived'|'on_trip'|'completed'|'cancelled'|'not_found', driver? }
//   cancel(rideRef, reason)                                      -> { outcome:'success', feeToman } | { outcome:'failure', reason }
// Rules shared with flights/top-up: idempotent per requestKey, unknown answers are resolved by status(), money (if ever enabled) is held before
// requestRide and captured only on 'completed'.
const NOT = op => Object.assign(new Error('NOT_SUPPORTED: ' + op), { code: 'NOT_SUPPORTED' });
class TaxiProviderPort {
  get name() { return 'none'; }
  get capabilities() { return { estimate: false, requestRide: false, status: false, cancel: false }; }
  async estimate() { throw NOT('estimate'); }
  async requestRide() { throw NOT('requestRide'); }
  async status() { throw NOT('status'); }
  async cancel() { throw NOT('cancel'); }
}
// Sandbox adapter: same contract, fictional rides only (tests and demos).
class MockTaxiProvider extends TaxiProviderPort {
  constructor() { super(); this.rides = new Map(); this.seq = 0; }
  get name() { return 'mock-taxi'; }
  get capabilities() { return { estimate: true, requestRide: true, status: true, cancel: true }; }
  async estimate({ from, to }) {
    const ok = p => p && Number.isFinite(p.lat) && Number.isFinite(p.lng); if (!ok(from) || !ok(to)) return { outcome: 'failure', reason: 'invalid_points' };
    const km = Math.hypot(from.lat - to.lat, from.lng - to.lng) * 111 * 1.3; return { outcome: 'success', priceToman: Math.max(60000, Math.round(km * 25000 / 1000) * 1000), etaMinutes: 6, quoteId: 'Q-' + (++this.seq) };
  }
  async requestRide(key, r) { if (this.rides.has(key)) return { outcome: 'success', rideRef: this.rides.get(key).ref, repeated: true }; const ref = 'MOCKTAXI-' + (++this.seq); this.rides.set(key, { ref, status: 'searching', quoteId: r && r.quoteId }); return { outcome: 'success', rideRef: ref }; }
  async status(k) { const x = this.rides.get(k) || [...this.rides.values()].find(v => v.ref === k); return { outcome: 'success', status: x ? x.status : 'not_found' }; }
  async cancel(ref) { const x = [...this.rides.values()].find(v => v.ref === ref); if (!x) return { outcome: 'failure', reason: 'not_found' }; x.status = 'cancelled'; return { outcome: 'success', feeToman: 0 }; }
}
module.exports = { TaxiProviderPort, MockTaxiProvider };
