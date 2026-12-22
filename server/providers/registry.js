'use strict';
// R6.7 provider registry: one place that decides which booking provider is used, so more providers can be added later
// without touching the booking, wallet or admin code (each provider implements server/booking/provider-port.js).
// Owner decision 2026-12-21: Snapp Trip = primary provider (flights domestic + international, hotels); Charter724 EXCLUDED
// (its code stays in server/charter724 for history and is not used by bookings). Real bookings stay OFF everywhere.
const { MockProvider } = require('../booking/mock-provider');
const { SnappTripFlightProvider, readiness: snappReadiness, EVIDENCE: SNAPP_EVIDENCE } = require('./snapptrip-flight');

const DECISION = Object.freeze({ date: '2026-12-21', by: 'owner', primary: 'snapptrip' });
const EXCLUDED = Object.freeze({
  charter724: Object.freeze({ decision: DECISION.date, reason: 'Owner decision: Snapp Trip is the primary provider; Charter724 integration stopped. Code kept, not used for bookings.' }),
});
// Booking modes (BOOKING_MODE). Only sandbox modes exist; the database also refuses any other value (migrations 0005 + 0010).
const FLIGHT_MODES = Object.freeze({
  mock: { label: 'Mock provider (fictional offers, tests)', sandbox: true },
  assisted: { label: 'Assisted: an operator books by hand', sandbox: true },
  snapptrip_sandbox: { label: 'Snapp Trip sandbox (official API contract, test environment)', sandbox: true },
});
function modeProblems(mode, env) {
  if (EXCLUDED[mode]) return [mode + ' is excluded: ' + EXCLUDED[mode].reason];
  if (!FLIGHT_MODES[mode]) return ['BOOKING_MODE must be one of: ' + Object.keys(FLIGHT_MODES).join(', ') + ' (no real-provider mode exists)'];
  if (mode === 'snapptrip_sandbox') {
    if (isSimulator(env)) return env.WALLET_ENV === 'sandbox' ? [] : ['SNAPPTRIP_TRANSPORT=simulator needs WALLET_ENV=sandbox'];
    return snappReadiness(env).problems;
  }
  return [];
}
// R6.8 staging demo: the Snapp Trip provider code path with the local simulator as transport (fictional offers, labelled), until a
// Snapp Trip sandbox agency account exists. Refused unless the wallet is in sandbox mode.
const isSimulator = env => String(env.SNAPPTRIP_TRANSPORT || '').toLowerCase() === 'simulator';
function createFlightProvider(cfg, deps = {}) {
  const env = deps.env || process.env;
  if (cfg.mode === 'snapptrip_sandbox' && !deps.snappFlight && isSimulator(env)) {
    if (env.WALLET_ENV !== 'sandbox') throw Error('SNAPPTRIP_TRANSPORT=simulator needs WALLET_ENV=sandbox');
    const { createSnappSim, SIM_ENV } = require('./snapptrip-sim'), sim = createSnappSim({ variety: env.SNAPPTRIP_SIM_VARIETY === 'yes', script: /^[0-9]$/.test(String(env.SNAPPTRIP_SIM_SEATS || '')) ? { seats: Number(env.SNAPPTRIP_SIM_SEATS) } : undefined });   // R7.2 SIM_SEATS: tests run out of seats   // R7.1: richer fictional offers
    return new SnappTripFlightProvider({ env: SIM_ENV, send: sim.send, now: deps.now, simulated: true });
  }
  if (cfg.mode === 'snapptrip_sandbox') return deps.snappFlight || new SnappTripFlightProvider({ env, send: deps.send, now: deps.now });
  return new MockProvider({ assisted: cfg.mode === 'assisted' });
}
// Read-only status for the admin panel and docs. Never contains keys, URLs with secrets or customer data.
function providerCatalogue(env = process.env, bookingMode) {
  const snapp = isSimulator(env) ? { ok: true, problems: [] } : snappReadiness(env);
  return {
    decision: DECISION,
    bookingMode: bookingMode || null,
    flight: [
      { id: 'snapptrip', role: 'primary', environment: isSimulator(env) ? 'simulator (fictional offers, staging demo)' : 'sandbox', ready: snapp.ok, problems: snapp.problems, operations: SNAPP_EVIDENCE,
        services: ['domestic flights', 'international flights'], realBookings: false },
      { id: 'mock', role: 'testing', environment: 'sandbox', ready: true, realBookings: false },
      { id: 'assisted', role: 'fallback (operator)', environment: 'sandbox', ready: true, realBookings: false },
    ],
    hotel: [
      { id: 'snapptrip', role: 'primary', environment: 'awaiting official hotel API documentation and sandbox host', ready: false,
        operations: { availability: 'BLOCKED', rooms: 'BLOCKED', booking: 'BLOCKED', cancellation: 'BLOCKED' }, realBookings: false },
      { id: 'assisted', role: 'current (staff confirm outside the platform, no payment)', environment: 'sandbox', ready: true, realBookings: false },
    ],
    // R7.0: every other external connection, with exactly what is still missing. Interfaces and sandbox adapters exist for all of them.
    services: [
      { id: 'payment', area: 'wallet top-up', port: 'server/payments/gateway-port.js', adapter: 'sandbox', ready: false, realMoney: false,
        needs: ['licensed gateway contract (Iran and/or Iraq)', 'API documentation', 'test merchant id + key', 'callback IP list or signing method'], env: ['WALLET_PAYMENT_PROVIDER', 'PAYMENT_GATEWAY_*'] },
      { id: 'telecom', area: 'mobile top-up and data packages', port: 'server/telecom/provider.js', adapter: 'mock-telecom', ready: false, realMoney: false,
        needs: ['supplier contract', 'API documentation (fulfil + lookup by our request key)', 'test account + key', 'wholesale prices'], env: ['TELECOM_ORDERS_MODE', 'TELECOM_PROVIDER_*'] },
      { id: 'taxi', area: 'taxi rides', port: 'server/taxi/provider-port.js', adapter: 'assisted + mock-taxi', ready: false, realMoney: false,
        needs: ['Snapp (or other) ride API access', 'estimate/request/status/cancel documentation', 'test key'], env: ['TAXI_PROVIDER_*'] },
      { id: 'vpn', area: 'VPN subscriptions', port: 'server/vpn/provider.js', adapter: 'mock-vpn', ready: false, realMoney: false,
        needs: ['panel/reseller API documentation (create, lookup, revoke)', 'test key'], env: ['VPN_ORDERS_MODE', 'VPN_PROVIDER_*'] },
      { id: 'maps', area: 'maps, geocoding and road routes (taxi, hotel locations)', port: 'server/maps/provider-port.js', adapter: 'straight-line estimate + OpenStreetMap tiles (demo policy)', ready: false, realMoney: false,
        needs: ['licensed map provider (e.g. Neshan, Map.ir, Google, Mapbox)', 'server-side API key', 'tile/usage terms for Iran and Iraq'], env: ['MAPS_PROVIDER', 'MAPS_API_KEY'] },
      { id: 'mail', area: 'account e-mail (verification, password reset)', port: 'server/customers/mail-delivery.js', adapter: String(env.MAIL_DELIVERY || 'off'),
        ready: ['resend', 'brevo'].includes(String(env.MAIL_DELIVERY)) && !/@resend\.dev>?$/i.test(String(env.MAIL_FROM || '').trim()), realMoney: false,
        needs: ['own domain', 'domain verified at Resend (DNS records)', 'MAIL_FROM on that domain'], env: ['MAIL_DELIVERY', 'MAIL_API_KEY', 'MAIL_FROM', 'ACCOUNTS_MODE'] },
    ],
    excluded: EXCLUDED,
  };
}
module.exports = { createFlightProvider, providerCatalogue, modeProblems, FLIGHT_MODES, EXCLUDED, DECISION };
