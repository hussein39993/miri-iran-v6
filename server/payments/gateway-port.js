'use strict';
// R7.0 payment gateway port: the single contract a licensed Iranian or Iraqi gateway adapter must implement for WALLET TOP-UPS.
// The money side already exists: wallet_payment_intents (pending -> succeeded/failed/...) + wallet_provider_events (unique per provider event,
// so a replayed callback is harmless) + ledger deposit only after a VERIFIED success. Real gateways stay impossible until an adapter is approved:
// ledger config accepts WALLET_PAYMENT_PROVIDER=sandbox only, and the database accepts providers 'sandbox' and 'tomancash' only.
const crypto = require('crypto');
class GatewayPort {
  get name() { return 'none'; }
  // -> { redirectUrl, providerRef }  (the customer pays on the gateway's own page; we never see card data)
  async createPayment(/* { intentId, amountToman, returnUrl, description } */) { throw Object.assign(new Error('NOT_SUPPORTED'), { code: 'NOT_SUPPORTED' }); }
  // -> { valid, eventId, providerRef, status: 'succeeded'|'failed', amountToman }  signature + amount checked; never trusts the browser redirect alone
  verifyCallback(/* { headers, rawBody } */) { throw Object.assign(new Error('NOT_SUPPORTED'), { code: 'NOT_SUPPORTED' }); }
  // -> { status: 'succeeded'|'failed'|'pending'|'not_found', amountToman }   server-to-server confirmation before crediting
  async queryPayment(/* providerRef */) { throw Object.assign(new Error('NOT_SUPPORTED'), { code: 'NOT_SUPPORTED' }); }
}
// Sandbox gateway: same contract, HMAC-SHA256 signed callbacks, no real money. Used by tests and the staging demo only.
class SandboxGateway extends GatewayPort {
  constructor({ secret, now = Date.now } = {}) { super(); if (!secret || String(secret).length < 32) throw new Error('sandbox gateway secret (32+ chars) required'); this.secret = String(secret); this.now = now; this.payments = new Map(); }
  get name() { return 'sandbox'; }
  async createPayment({ intentId, amountToman, returnUrl }) {
    if (!/^[0-9a-f-]{36}$/.test(String(intentId)) || !Number.isSafeInteger(amountToman) || amountToman <= 0) throw Object.assign(new Error('VALIDATION'), { code: 'VALIDATION' });
    const ref = 'SBX-' + crypto.randomBytes(8).toString('hex'); this.payments.set(ref, { intentId, amountToman, status: 'pending' });
    return { providerRef: ref, redirectUrl: String(returnUrl || '/') + '#sandbox-pay/' + ref };
  }
  sign(rawBody, ts) { return crypto.createHmac('sha256', this.secret).update(ts + '.' + rawBody).digest('hex'); }
  // test helper: what the sandbox "bank" would send
  callbackFor(ref, status) { const p = this.payments.get(ref); if (p) p.status = status; const body = JSON.stringify({ eventId: 'evt-' + crypto.randomBytes(6).toString('hex'), providerRef: ref, status, amountToman: p ? p.amountToman : 0 }), ts = String(Math.floor(this.now() / 1000)); return { headers: { 'x-sandbox-timestamp': ts, 'x-sandbox-signature': this.sign(body, ts) }, rawBody: body }; }
  verifyCallback({ headers, rawBody }) {
    const ts = String(headers['x-sandbox-timestamp'] || ''), sig = String(headers['x-sandbox-signature'] || '');
    if (!/^\d{10}$/.test(ts) || Math.abs(this.now() / 1000 - Number(ts)) > 300 || !/^[0-9a-f]{64}$/.test(sig)) return { valid: false, reason: 'stale_or_malformed' };
    const ok = crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(this.sign(rawBody, ts), 'hex')); if (!ok) return { valid: false, reason: 'bad_signature' };
    let b; try { b = JSON.parse(rawBody); } catch { return { valid: false, reason: 'bad_json' }; }
    const p = this.payments.get(b.providerRef); if (!p || p.amountToman !== b.amountToman || !['succeeded', 'failed'].includes(b.status)) return { valid: false, reason: 'mismatch' };
    return { valid: true, eventId: b.eventId, providerRef: b.providerRef, status: b.status, amountToman: b.amountToman };
  }
  async queryPayment(ref) { const p = this.payments.get(ref); return p ? { status: p.status, amountToman: p.amountToman } : { status: 'not_found' }; }
}
module.exports = { GatewayPort, SandboxGateway };
