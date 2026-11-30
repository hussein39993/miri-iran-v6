'use strict';
// Payment-provider seam for the future Toman Cash integration (Stage 3C). NO real provider is active.
//
// A provider adapter must implement:
//   name                                   'sandbox' | 'tomancash'
//   live                                   true only for adapters that move real money
//   async createCharge({ intentId, amountToman, currency:'IRT', returnUrl })  -> { providerRef, redirectUrl|null }
//   async verifyCallback({ rawBody, headers })                                -> { eventId, providerRef, outcome:'succeeded'|'failed'|'cancelled', amountToman }
//   async inquire({ providerRef })                                            -> { outcome:'pending'|'succeeded'|'failed'|'cancelled', amountToman }
// The ledger never calls a gateway itself: a charge creates a "deposit_pending" row, and the verified result confirms or cancels it
// (service.resolveDepositIntent). Gateway callbacks must be stored first in wallet_provider_events (unique per provider + event id).
const { AppError } = require('../../errors');

const sandbox = Object.freeze({
  name: 'sandbox', live: false,
  async createCharge({ intentId }) { return { providerRef: 'sbx_' + String(intentId).replace(/-/g, '').slice(0, 24), redirectUrl: null }; },
  async verifyCallback() { throw new AppError(501, 'NOT_IMPLEMENTED', 'The sandbox provider has no callbacks; use the admin resolve endpoint.'); },
  async inquire() { throw new AppError(501, 'NOT_IMPLEMENTED', 'The sandbox provider cannot be queried.'); }
});
// Placeholder only. It holds no credentials, makes no network calls and refuses every operation until Stage 3C replaces it.
const tomancash = Object.freeze({
  name: 'tomancash', live: true,
  async createCharge() { throw new AppError(503, 'PROVIDER_DISABLED', 'The Toman Cash gateway is not activated.'); },
  async verifyCallback() { throw new AppError(503, 'PROVIDER_DISABLED', 'The Toman Cash gateway is not activated.'); },
  async inquire() { throw new AppError(503, 'PROVIDER_DISABLED', 'The Toman Cash gateway is not activated.'); }
});
function getProvider(name) {
  if (name === 'sandbox') return sandbox;
  if (name === 'tomancash') return tomancash;
  throw new AppError(400, 'UNKNOWN_PROVIDER', 'Unknown payment provider.', { provider: 'invalid' });
}
// Only providers that are NOT live may be used for a charge.
function usableProvider(name) { const p = getProvider(name); if (p.live) throw new AppError(503, 'PROVIDER_DISABLED', 'This payment provider is not activated.'); return p; }
module.exports = { getProvider, usableProvider, sandbox, tomancash };
