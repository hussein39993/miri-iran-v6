'use strict';
// Wallet ledger configuration (Stage 3B). Real money is NOT available: WALLET_ENV must be "sandbox" and the only payment provider is "sandbox".
// Problems are reported by NAME only; secret values are never echoed. Nothing here reads gateway credentials.
const { MAX_TX } = require('./money');
function loadLedgerConfig(env = process.env) {
  const problems = [];
  const int = (v, d, lo, hi) => { const n = Number(v); return Number.isSafeInteger(n) && n >= lo && n <= hi ? n : d; };
  const walletEnv = String(env.WALLET_ENV || 'sandbox'), provider = String(env.WALLET_PAYMENT_PROVIDER || 'sandbox');
  if (walletEnv !== 'sandbox') problems.push('WALLET_ENV must be "sandbox" (real money is not enabled)');
  if (provider !== 'sandbox') problems.push('WALLET_PAYMENT_PROVIDER "' + provider.slice(0, 20) + '" is not available (only "sandbox"; the Toman Cash gateway is not activated)');
  const finance = String(env.WALLET_FINANCE_ADMINS || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 10);
  return {
    enabled: String(env.WALLET_LEDGER_ENABLED) !== 'false',            // kill switch: false switches every wallet money endpoint off
    configured: problems.length === 0, problems, environment: 'sandbox', paymentProvider: 'sandbox',
    financeAdmins: finance,                                           // admin user names allowed to use wallet admin APIs (default: the single configured admin)
    adminMoneyOps: String(env.WALLET_ADMIN_MONEY_OPS) !== 'false',    // false = admin APIs become read-only
    adminMaxToman: int(env.WALLET_ADMIN_MAX_AMOUNT_TOMAN, 50000000, 1, MAX_TX),
    selfDeposit: String(env.WALLET_SANDBOX_SELF_DEPOSIT) !== 'false', // customers may add SANDBOX test money to their own wallet (capped)
    selfDepositMaxToman: int(env.WALLET_SELF_DEPOSIT_MAX_TOMAN, 1000000, 1, MAX_TX),
    selfDepositDailyToman: int(env.WALLET_SELF_DEPOSIT_DAILY_TOMAN, 5000000, 1, MAX_TX),
    customerWritesPerMin: int(env.WALLET_CUSTOMER_WRITES_PER_MIN, 20, 1, 1000), customerReadsPerMin: int(env.WALLET_CUSTOMER_READS_PER_MIN, 120, 1, 10000), adminRequestsPerMin: int(env.WALLET_ADMIN_REQUESTS_PER_MIN, 120, 1, 10000),
    reservationDefaultTtlSec: int(env.WALLET_RESERVATION_TTL_SEC, 900, 60, 30 * 86400)
  };
}
module.exports = { loadLedgerConfig };
