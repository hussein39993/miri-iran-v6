'use strict';
// R6.8 candidate startup guard: the staging test switch widens ONLY simulated bookings and owner sandbox test funds.
const { test } = require('node:test'), assert = require('node:assert/strict'), { candidateProblems } = require('../server/candidate-guard');
const base = { CANDIDATE_CONFIRM_ISOLATED_DATABASE: 'yes', DATABASE_URL: 'postgres://x', DB_SCHEMA: 'sandbox_staging', WALLET_ENV: 'sandbox', MAIL_MODE: 'sandbox', BOOKINGS_ENABLED: 'false',
  ALLOW_LIVE_TRANSACTIONS: 'false', DB_AUTO_MIGRATE: 'false', WALLET_ADMIN_MONEY_OPS: 'false', WALLET_SANDBOX_SELF_DEPOSIT: 'false' };
const demo = { ...base, CANDIDATE_STAGING_TESTS: 'yes', BOOKINGS_ENABLED: 'true', BOOKING_MODE: 'snapptrip_sandbox', SNAPPTRIP_TRANSPORT: 'simulator', WALLET_ADMIN_MONEY_OPS: 'true' };
test('defaults unchanged: the R6.6 staging settings still pass, anything live is refused', () => {
  assert.deepEqual(candidateProblems(base), []);
  for (const [k, v] of [['BOOKINGS_ENABLED', 'true'], ['WALLET_ADMIN_MONEY_OPS', 'true'], ['ALLOW_LIVE_TRANSACTIONS', 'true'], ['WALLET_SANDBOX_SELF_DEPOSIT', 'true'], ['DB_AUTO_MIGRATE', 'true'],
    ['WALLET_ENV', 'live'], ['MAIL_MODE', 'smtp'], ['DB_SCHEMA', 'public'], ['CANDIDATE_CONFIRM_ISOLATED_DATABASE', 'no']]) assert.ok(candidateProblems({ ...base, [k]: v }).length, k + '=' + v + ' must be refused');
});
test('staging test switch: simulated bookings and owner test funds only', () => {
  assert.deepEqual(candidateProblems(demo), []);
  assert.deepEqual(candidateProblems({ ...demo, BOOKING_MODE: 'mock', SNAPPTRIP_TRANSPORT: '' }), []);
  assert.ok(candidateProblems({ ...demo, SNAPPTRIP_TRANSPORT: '' }).length, 'real Snapp Trip sandbox transport refused on staging bookings');
  assert.ok(candidateProblems({ ...demo, BOOKING_MODE: 'assisted' }).length);
  assert.ok(candidateProblems({ ...demo, BOOKING_MODE: 'charter724' }).length);
  assert.ok(candidateProblems({ ...demo, CANDIDATE_STAGING_TESTS: 'no' }).length, 'switch required');
  assert.ok(candidateProblems({ ...demo, ALLOW_LIVE_TRANSACTIONS: 'true' }).length, 'never live');
  assert.ok(candidateProblems({ ...demo, WALLET_SANDBOX_SELF_DEPOSIT: 'true' }).length);
  assert.ok(candidateProblems({ ...demo, SNAPPTRIP_MODE: 'production' }).length);
});
