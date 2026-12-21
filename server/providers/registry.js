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
  if (mode === 'snapptrip_sandbox') return snappReadiness(env).problems;
  return [];
}
function createFlightProvider(cfg, deps = {}) {
  if (cfg.mode === 'snapptrip_sandbox') return deps.snappFlight || new SnappTripFlightProvider({ env: deps.env || process.env, send: deps.send, now: deps.now });
  return new MockProvider({ assisted: cfg.mode === 'assisted' });
}
// Read-only status for the admin panel and docs. Never contains keys, URLs with secrets or customer data.
function providerCatalogue(env = process.env, bookingMode) {
  const snapp = snappReadiness(env);
  return {
    decision: DECISION,
    bookingMode: bookingMode || null,
    flight: [
      { id: 'snapptrip', role: 'primary', environment: 'sandbox', ready: snapp.ok, problems: snapp.problems, operations: SNAPP_EVIDENCE,
        services: ['domestic flights', 'international flights'], realBookings: false },
      { id: 'mock', role: 'testing', environment: 'sandbox', ready: true, realBookings: false },
      { id: 'assisted', role: 'fallback (operator)', environment: 'sandbox', ready: true, realBookings: false },
    ],
    hotel: [
      { id: 'snapptrip', role: 'primary', environment: 'awaiting official hotel API documentation and sandbox host', ready: false,
        operations: { availability: 'BLOCKED', rooms: 'BLOCKED', booking: 'BLOCKED', cancellation: 'BLOCKED' }, realBookings: false },
      { id: 'assisted', role: 'current (staff confirm outside the platform, no payment)', environment: 'sandbox', ready: true, realBookings: false },
    ],
    excluded: EXCLUDED,
  };
}
module.exports = { createFlightProvider, providerCatalogue, modeProblems, FLIGHT_MODES, EXCLUDED, DECISION };
