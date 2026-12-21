'use strict';
// Separate release entry point; existing preview and candidate are unchanged.
// Never runs migrations automatically. All commerce and customer authentication remains closed.
const http = require('node:http'), path = require('node:path');
const { loadConfig } = require('./config');
const { createApp } = require('./app');
const { validAdminConfig } = require('../tools/provision-admin');
const { createLogger } = require('./redact');
const { ownerReleaseProblems } = require('./owner-release-guard');
const { status } = require('./db/migrate');
const problems = ownerReleaseProblems(process.env);
if (problems.length || !validAdminConfig(process.env)) throw Error('Owner release configuration refused: ' + problems.join('; '));
const cfg = {...loadConfig(process.env, null), host:'0.0.0.0', mode:'demo', allowLiveTransactions:false, serveStatic:true};
const logger = createLogger();
const app = createApp(cfg, { candidate:true, ownerOnly:true, logger });
(async () => {
  const accounts = await app.accounts.init();
  if (accounts.status !== 'ready') throw Error('Accounts not ready');
  for (const track of ['migrations-3c','migrations-ops']) {
    const s = await status(app.accounts.db, 'sandbox', path.join(__dirname,'db',track));
    if (s.pending.length || s.changed.length) throw Error('Migration readiness failed');
  }
  if (!app.staff || !(await app.staff.init()).ready || !app.staff.ownerMfa) throw Error('Owner MFA not ready');
  http.createServer((req,res) => {
    // The service is exposed by Render's HTTPS proxy; force Secure owner cookies.
    req.headers['x-forwarded-proto']='https';
    app.handler(req,res);
  }).listen(cfg.port,cfg.host,()=>logger.info('Miri owner-only release ready; commerce and customer registration disabled'));
})().catch(() => { console.error('Owner release failed readiness; no traffic accepted.'); process.exit(1); });
