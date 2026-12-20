'use strict';
// Explicit opt-in staging only. npm start on main retains the published preview.
const http = require('node:http');
const { loadConfig } = require('./config');
const { createApp } = require('./app');
const { createAuth } = require('./wallet/auth');
const { createLogger } = require('./redact');
const { createSandboxSearch } = require('../r532-preview/sandbox-search.cjs');
if (process.env.CANDIDATE_CONFIRM_ISOLATED_DATABASE !== 'yes' || !process.env.DATABASE_URL || !/^sandbox_[a-z0-9_]{1,30}$/.test(process.env.DB_SCHEMA || '')) {
  throw Error('Candidate requires an explicitly named isolated sandbox_<name> PostgreSQL schema.');
}
if (process.env.WALLET_ENV !== 'sandbox' || process.env.MAIL_MODE !== 'sandbox' ||
    process.env.BOOKINGS_ENABLED !== 'false' || process.env.ALLOW_LIVE_TRANSACTIONS !== 'false' ||
    process.env.DB_AUTO_MIGRATE !== 'false' || process.env.WALLET_ADMIN_MONEY_OPS !== 'false' ||
    process.env.WALLET_SANDBOX_SELF_DEPOSIT !== 'false') {
  throw Error('Candidate refuses live money, booking and implicit migrations; see docs/UNIFIED-CANDIDATE.md.');
}
if (!createAuth(process.env).configured || !process.env.WALLET_ADMIN_USER || /@/.test(process.env.WALLET_ADMIN_USER))
  throw Error('Set a dedicated non-email administrator username, scrypt hash and secure session secret in staging secret storage.');
const cfg = {...loadConfig(), host: '0.0.0.0', mode: 'demo', allowLiveTransactions: false };
const logger = createLogger();
const app = createApp(cfg, { candidate: true, logger, sandboxSearch: createSandboxSearch() });
(async () => {
  const state = await app.accounts.init();
  if (state.status !== 'ready') throw Error('Candidate PostgreSQL account schema not ready.');
  http.createServer(app.handler).listen(cfg.port, cfg.host, () => logger.info('Miri unified admin sandbox candidate ready'));
})().catch(() => { console.error('Candidate failed readiness checks. See secure staging logs.'); process.exit(1); });
