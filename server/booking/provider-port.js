'use strict';
// The only door between our booking logic and a booking provider. Anything not proven in the provider's OFFICIAL documentation is reported as NOT_SUPPORTED.
// Outcomes are always one of: { outcome: 'success', ... } | { outcome: 'failure', code } | { outcome: 'unknown' }. "unknown" is a first-class answer (timeouts, dropped connections).
const NONE = Object.freeze({ reserve: false, ticket: false, cancel: false, lookup: false, lookupAuthoritative: false, callbacks: false, idempotentRequestKey: false, requiresHumanStep: false });
class NotSupported extends Error { constructor(op) { super('NOT_SUPPORTED: ' + op); this.code = 'NOT_SUPPORTED'; } }
class ProviderPort {
  get name() { return 'none'; }
  get capabilities() { return NONE; }
  async quote() { throw new NotSupported('quote'); }
  async reserve() { throw new NotSupported('reserve'); }
  async ticket() { throw new NotSupported('ticket'); }
  async cancel() { throw new NotSupported('cancel'); }
  async lookup() { throw new NotSupported('lookup'); }
}
// Runs a provider call with a hard timeout. A timeout or exception is NOT a failure: it is an unknown outcome (the call may still complete at the provider).
async function callProvider(fn, timeoutMs = 15000) {
  let timer; const timeout = new Promise(res => { timer = setTimeout(() => res({ outcome: 'unknown', reason: 'timeout' }), timeoutMs); });
  try { const r = await Promise.race([Promise.resolve().then(fn), timeout]); return r && typeof r.outcome === 'string' ? r : { outcome: 'unknown', reason: 'unreadable answer' }; }
  catch (e) { return e && e.code === 'NOT_SUPPORTED' ? { outcome: 'failure', code: 'NOT_SUPPORTED' } : { outcome: 'unknown', reason: String(e && e.code || e && e.message || 'error').slice(0, 80) }; }
  finally { clearTimeout(timer); }
}
module.exports = { ProviderPort, NotSupported, callProvider, NONE };
