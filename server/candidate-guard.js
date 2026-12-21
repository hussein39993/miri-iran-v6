'use strict';
// Startup guard of the unified candidate (staging). Refuses anything that could move real money or reach a real provider.
// R6.8: CANDIDATE_STAGING_TESTS=yes (staging only) additionally allows, and ONLY these:
//   * BOOKINGS_ENABLED=true with BOOKING_MODE=mock, or BOOKING_MODE=snapptrip_sandbox + SNAPPTRIP_TRANSPORT=simulator (fictional offers);
//   * WALLET_ADMIN_MONEY_OPS=true: the OWNER may add SANDBOX test money to wallets (capped, audited) so bookings can be tested.
// Still refused always: live transactions, customer self-deposit, implicit migrations, non-sandbox wallet or mail, non-isolated schema.
function candidateProblems(env) {
  const p = [], is = (k, v) => String(env[k] === undefined ? '' : env[k]) === v;
  if (!is('CANDIDATE_CONFIRM_ISOLATED_DATABASE', 'yes') || !env.DATABASE_URL || !/^sandbox_[a-z0-9_]{1,30}$/.test(env.DB_SCHEMA || '')) p.push('isolated sandbox_<name> schema required');
  if (!is('WALLET_ENV', 'sandbox') || !is('MAIL_MODE', 'sandbox')) p.push('wallet and mail must be sandbox');
  if (!is('ALLOW_LIVE_TRANSACTIONS', 'false') || !is('DB_AUTO_MIGRATE', 'false') || !is('WALLET_SANDBOX_SELF_DEPOSIT', 'false')) p.push('live transactions, self-deposit and implicit migrations must be off');
  const tests = is('CANDIDATE_STAGING_TESTS', 'yes');
  const simulated = is('BOOKING_MODE', 'mock') || (is('BOOKING_MODE', 'snapptrip_sandbox') && String(env.SNAPPTRIP_TRANSPORT || '').toLowerCase() === 'simulator');
  if (!is('BOOKINGS_ENABLED', 'false') && !(tests && is('BOOKINGS_ENABLED', 'true') && simulated)) p.push('bookings: only with CANDIDATE_STAGING_TESTS=yes and a simulated provider (mock or Snapp Trip simulator)');
  if (!is('WALLET_ADMIN_MONEY_OPS', 'false') && !(tests && is('WALLET_ADMIN_MONEY_OPS', 'true'))) p.push('admin money operations: only with CANDIDATE_STAGING_TESTS=yes (sandbox test funds)');
  if (env.SNAPPTRIP_MODE && /^prod/i.test(env.SNAPPTRIP_MODE)) p.push('Snapp Trip production is refused');
  return p;
}
module.exports = { candidateProblems };
