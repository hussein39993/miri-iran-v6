'use strict';
// Booking configuration (SANDBOX). Everything is OFF unless BOOKINGS_ENABLED=true. Modes: mock, assisted, snapptrip_sandbox (R6.7, owner decision
// 2026-12-21: Snapp Trip primary, Charter724 excluded). No real-provider mode exists; see server/providers/registry.js.
const { modeProblems } = require('../providers/registry');
const hex64 = /^[0-9a-fA-F]{64}$/;
function loadBookingConfig(env = process.env) {
  const problems = [], enabled = String(env.BOOKINGS_ENABLED || '').toLowerCase() === 'true';
  const mode = String(env.BOOKING_MODE || 'mock').toLowerCase(); problems.push(...modeProblems(mode, env));
  const int = (k, d, lo, hi) => { const raw = env[k]; if (raw === undefined || raw === '') return d; const n = Number(raw); if (!Number.isInteger(n) || n < lo || n > hi) { problems.push(k + ' must be an integer ' + lo + '..' + hi); return d; } return n; };
  const feeType = String(env.BOOKING_PLATFORM_FEE_TYPE || 'none').toLowerCase(); let feePolicy = { type: 'none' };
  if (feeType === 'fixed') feePolicy = { type: 'fixed', toman: int('BOOKING_PLATFORM_FEE_TOMAN', 0, 0, 100000000) };
  else if (feeType === 'percent') feePolicy = { type: 'percent', bps: int('BOOKING_PLATFORM_FEE_BPS', 0, 0, 10000) };
  else if (feeType !== 'none') problems.push('BOOKING_PLATFORM_FEE_TYPE must be none, fixed or percent');
  const piiKey = env.BOOKING_PII_KEY || ''; if (enabled && !hex64.test(piiKey)) problems.push('BOOKING_PII_KEY (64 hex characters) is required when bookings are enabled');
  return { enabled, mode, problems, configured: enabled && !problems.length, piiKey, feePolicy,
    refundablePlatformFee: String(env.BOOKING_PLATFORM_FEE_REFUNDABLE === undefined ? 'true' : env.BOOKING_PLATFORM_FEE_REFUNDABLE).toLowerCase() !== 'false',
    holdSeconds: int('BOOKING_HOLD_SECONDS', 900, 60, 3600), maxPassengers: int('BOOKING_MAX_PASSENGERS', 9, 1, 9), writesPerMin: int('BOOKING_WRITES_PER_MIN', 6, 1, 120), readsPerMin: int('BOOKING_READS_PER_MIN', 60, 1, 600),
    requirePassportIssueDate: String(env.BOOKING_REQUIRE_PASSPORT_ISSUE_DATE || '').toLowerCase() === 'true',   // R7.2: off (issue date not collected)
    passportMinMonths: int('BOOKING_PASSPORT_MIN_MONTHS', 6, 0, 24), staleMs: int('BOOKING_STALE_SECONDS', 120, 10, 3600) * 1000 };
}
module.exports = { loadBookingConfig };
