'use strict';
// VPN provider port. Only the SANDBOX mock exists: it returns clearly fake configuration and never a working VPN.
// A real provider adapter must implement: create(requestKey, order) -> { outcome:'success', ref, config, expiresAt } | { outcome:'rejected' },
// lookup(requestKey) -> { outcome:'success', status:'active'|'not_found', ref, config } and revoke(ref). Idempotent per requestKey.
const crypto = require('crypto');
class MockVpnProvider {
  constructor(opts = {}) { this.o = Object.assign({ defaults: {} }, opts); this.subs = new Map(); this.calls = []; this.tag = crypto.randomBytes(4).toString('hex'); this.seq = 0; }
  get name() { return 'mock-vpn'; }
  get capabilities() { return { lookup: true, lookupAuthoritative: true, revoke: true }; }
  _make(key, months) { const ref = 'MOCKVPN-' + this.tag + '-' + String(++this.seq).padStart(5, '0'); const s = { key, ref, months, active: true,
    config: '# SANDBOX ONLY - not a working VPN\n# Miri Iran test subscription ' + ref + '\n[Interface]\nPrivateKey = SANDBOX-' + crypto.randomBytes(16).toString('base64') + '\nAddress = 10.255.0.' + (this.seq % 250 + 2) + '/32\n' };
    this.subs.set(key, s); return s; }
  async create(key, order) {
    this.calls.push(['create', key]);
    if (this.subs.has(key)) { const s = this.subs.get(key); return { outcome: 'success', ref: s.ref, config: s.config, repeated: true }; }   // idempotent
    const mode = this.o.defaults.create;
    if (mode === 'reject') return { outcome: 'rejected', reason: 'sandbox rejection' };
    if (mode === 'timeout') { await new Promise(r => setTimeout(r, 10_000)); }
    if (mode === 'late_success') { this._make(key, order.months); const e = new Error('socket reset'); e.code = 'ECONNRESET'; throw e; }
    const s = this._make(key, order.months); return { outcome: 'success', ref: s.ref, config: s.config };
  }
  async lookup(key) { this.calls.push(['lookup', key]); const s = this.subs.get(key); return s ? { outcome: 'success', status: s.active ? 'active' : 'revoked', ref: s.ref, config: s.config } : { outcome: 'success', status: 'not_found' }; }
  async revoke(ref) { this.calls.push(['revoke', ref]); for (const s of this.subs.values()) if (s.ref === ref) s.active = false; return { outcome: 'success' }; }
}
// Calls the provider with a timeout. 'unknown' means: we do not know whether it happened -> never release or capture on it.
async function callProvider(fn, ms) {
  let t; try { return await Promise.race([fn(), new Promise(r => { t = setTimeout(() => r({ outcome: 'unknown', reason: 'timeout' }), ms); })]); }
  catch (e) { return { outcome: 'unknown', reason: (e && e.code) || 'error' }; } finally { clearTimeout(t); }
}
module.exports = { MockVpnProvider, callProvider };
