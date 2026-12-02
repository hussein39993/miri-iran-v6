'use strict';
// Stage 3C booking tables (SANDBOX). A separate track, so the Stage 3B migration folder and its tests stay exactly as they were.
//   PowerShell:  npm.cmd run db:migrate-3c            apply 0005 (safe to repeat)
//                npm.cmd run db:migrate-3c -- --status
// Needs migrations 0001-0004 applied first (npm.cmd run db:migrate). Never run against anything but the sandbox schema.
const path = require('path');
const { loadAccountsConfig } = require('../server/customers/config');
const { createDb } = require('../server/db/pool');
const { runMigrations, status } = require('../server/db/migrate');
const DIR_3C = path.join(__dirname, '..', 'server', 'db', 'migrations-3c');
(async () => {
  const cfg = loadAccountsConfig(), missing = cfg.problems.filter(p => /DATABASE_URL|DB_SCHEMA|WALLET_ENV/.test(p));
  if (missing.length) { console.error('Cannot continue: ' + missing.join('; ')); process.exit(1); }
  const db = createDb({ url: cfg.databaseUrl, schema: cfg.schema, ssl: cfg.databaseSsl, logger: { error: m => console.error(m) } });
  try {
    if (process.argv.includes('--status')) { console.log(JSON.stringify({ stage3b: await status(db, cfg.schema), stage3c: await status(db, cfg.schema, DIR_3C) }, null, 2)); return; }
    const base = await status(db, cfg.schema);
    if (base.pending.length || base.applied < 4) throw new Error('Stage 3B migrations are not all applied yet. Run: npm.cmd run db:migrate');
    const r = await runMigrations(db, { schema: cfg.schema, dir: DIR_3C, logger: { info: m => console.log(m) } });
    console.log(r.ran.length ? 'Applied: ' + r.ran.join(', ') : 'Stage 3C tables are already up to date');
  } catch (e) { console.error('Migration failed: ' + e.message); process.exitCode = 1; } finally { await db.close(); }
})();
