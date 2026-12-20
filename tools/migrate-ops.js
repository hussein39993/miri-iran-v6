'use strict';
// Applies the operations track (server/db/migrations-ops: 0007 staff access + VPN catalogue) to an explicit SANDBOX schema.
//   CONFIRM_SANDBOX_OPS_MIGRATION=yes DATABASE_URL=... DB_SCHEMA=sandbox_<name> WALLET_ENV=sandbox  npm run db:migrate-ops
//   add --status to only show pending / changed files.
const path = require('path');
const { createDb } = require('../server/db/pool');
const { runMigrations, status } = require('../server/db/migrate');
const env = process.env, schema = env.DB_SCHEMA || '', DIR = path.join(__dirname, '..', 'server', 'db', 'migrations-ops');
if (!/^sandbox(_[a-z0-9_]{1,30})?$/.test(schema) || env.WALLET_ENV !== 'sandbox' || !env.DATABASE_URL || env.CONFIRM_SANDBOX_OPS_MIGRATION !== 'yes')
  throw Error('Require DB_SCHEMA=sandbox or sandbox_<name>, WALLET_ENV=sandbox, DATABASE_URL and CONFIRM_SANDBOX_OPS_MIGRATION=yes.');
const db = createDb({ url: env.DATABASE_URL, schema, ssl: env.DATABASE_SSL || 'auto' });
(async () => {
  if (process.argv.includes('--status')) console.log(JSON.stringify(await status(db, schema, DIR)));
  else { const r = await runMigrations(db, { schema, dir: DIR }); console.log('Operations migrations: applied ' + r.ran.length + ' (' + (r.ran.join(', ') || 'none pending') + ').'); }
})().catch(e => { console.error('Operations migration failed: ' + String(e && e.message).replace(/postgres(ql)?:\/\/\S+/g, 'postgres://***')); process.exitCode = 1; }).finally(() => db.close());
