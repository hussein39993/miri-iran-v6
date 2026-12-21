'use strict';
// Explicit opt-in staging only. npm start on main retains the published preview.
const http = require('node:http');
const { loadConfig } = require('./config');
const { createApp } = require('./app');
const { validAdminConfig } = require('../tools/provision-admin');
const { createLogger } = require('./redact');
const { createSandboxSearch } = require('../r532-preview/sandbox-search.cjs');
const { candidateProblems } = require('./candidate-guard');   // R6.8: same rules as before + explicit staging test switch (see the file)
{ const problems = candidateProblems(process.env); if (problems.length) throw Error('Candidate refuses live money, real providers and implicit migrations: ' + problems.join('; ') + '. See docs/UNIFIED-CANDIDATE.md.'); }
if (!validAdminConfig(process.env))
  throw Error('Set a dedicated non-email administrator username, scrypt hash and secure session secret in staging secret storage.');
const cfg = {...loadConfig(), host: '0.0.0.0', mode: 'demo', allowLiveTransactions: false };
const logger = createLogger();
const app = createApp(cfg, { candidate: true, logger, sandboxSearch: createSandboxSearch() });
(async () => {
  const state = await app.accounts.init();
  if (state.status !== 'ready') throw Error('Candidate PostgreSQL account schema not ready.');
  const staff = app.staff ? await app.staff.init() : { ready: false };   // R6.3: staff access needs migration 0007 (npm run db:migrate-ops); without it only the owner can sign in
  if (!staff.ready) logger.info('Staff access not migrated yet: owner sign-in only');
  http.createServer(app.handler).listen(cfg.port, cfg.host, () => logger.info('Miri unified admin sandbox candidate ready'));
})().catch(() => { console.error('Candidate failed readiness checks. See secure staging logs.'); process.exit(1); });
