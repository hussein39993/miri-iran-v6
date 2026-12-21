'use strict';
// Telecom supplier port (top-up + internet packages). Only the SANDBOX mock exists; it never sends credit to a real phone.
// A real supplier adapter implements: fulfil(requestKey, { productCode, msisdn, country, operator }) -> { outcome:'success', ref } | { outcome:'rejected', reason },
// lookup(requestKey) -> { outcome:'success', status:'done'|'not_found', ref }. Idempotent per requestKey. Reversal of a real top-up is usually impossible.
const crypto = require('crypto');
class MockTelecomProvider {
  constructor(opts = {}) { this.o = Object.assign({ defaults: {} }, opts); this.done = new Map(); this.calls = []; this.tag = crypto.randomBytes(3).toString('hex'); this.seq = 0; }
  get name() { return 'mock-telecom'; }
  get capabilities() { return { lookup: true, lookupAuthoritative: true }; }
  async fulfil(key, order) {
    this.calls.push(['fulfil', key, order.productCode]);
    if (this.done.has(key)) return { outcome: 'success', ref: this.done.get(key), repeated: true };
    const m = this.o.defaults.fulfil;
    if (m === 'reject') return { outcome: 'rejected', reason: 'sandbox rejection' };
    if (m === 'timeout') await new Promise(r => setTimeout(r, 10_000));
    const ref = 'MOCKTEL-' + this.tag + '-' + String(++this.seq).padStart(5, '0');
    if (m === 'late_success') { this.done.set(key, ref); const e = new Error('socket reset'); e.code = 'ECONNRESET'; throw e; }
    this.done.set(key, ref); return { outcome: 'success', ref };
  }
  async lookup(key) { this.calls.push(['lookup', key]); return this.done.has(key) ? { outcome: 'success', status: 'done', ref: this.done.get(key) } : { outcome: 'success', status: 'not_found' }; }
}
module.exports = { MockTelecomProvider };
