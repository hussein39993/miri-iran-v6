'use strict';
// ROLLBACK of the Stage 3B wallet tables (SANDBOX only). The migration runner never goes backwards by itself: this tool does it on purpose.
//   node tools/rollback-wallet-3b.js --to 3 --yes-delete-wallet-data     removes migration 0004 only (payment-intent tables)
//   node tools/rollback-wallet-3b.js --to 2 --yes-delete-wallet-data     removes 0004 and 0003 = ALL wallets, balances and ledger rows (customers, sessions, audit log stay)
// Add --force to roll back even though wallets hold money / intents are pending (sandbox test money only).
// FIRST deploy the previous code version (Stage 3A); otherwise the next server start applies the migrations again (DB_AUTO_MIGRATE=true).
const fs = require('fs'), path = require('path');
const { SCHEMA_RE } = require('../server/db/pool');
const DIR = path.join(__dirname, '..', 'server', 'db', 'rollbacks'), LOCK_ID = 727001;
const STEPS = { 4: '0004_wallet_payment_intents.down.sql', 3: '0003_wallet_core.down.sql' };

async function rollback(db, { schema, to, force = false, dir = DIR, log = () => { } }) {
  if (!SCHEMA_RE.test(schema) || !/^sandbox/.test(schema)) throw new Error('Refused: only a schema whose name starts with "sandbox" can be rolled back.');
  if (to !== 2 && to !== 3) throw new Error('--to must be 3 (remove 0004) or 2 (remove 0004 and 0003).');
  const versions = to === 3 ? [4] : [4, 3], c = await db.connect(), done = [];
  try {
    await c.query('BEGIN');
    try {
      await c.query('SELECT pg_advisory_xact_lock($1)', [LOCK_ID]);
      await c.query('SET LOCAL search_path TO ' + schema + ', public');
      const applied = new Set((await c.query('SELECT version FROM ' + schema + '.schema_migrations')).rows.map(r => Number(r.version)));
      if (!force) {
        if (versions.includes(3) && applied.has(3)) { const r = await c.query('SELECT count(*)::int AS n FROM ' + schema + '.wallets WHERE available_balance <> 0 OR reserved_balance <> 0 OR pending_balance <> 0'); if (r.rows[0].n > 0) throw new Error('REFUSED: ' + r.rows[0].n + ' wallet(s) hold money. Use --force to delete sandbox test money as well.'); }
        if (versions.includes(4) && applied.has(4)) { const r = await c.query("SELECT count(*)::int AS n FROM " + schema + ".wallet_payment_intents WHERE status = 'pending'"); if (r.rows[0].n > 0) throw new Error('REFUSED: ' + r.rows[0].n + ' payment intent(s) are still pending. Use --force.'); }
      }
      for (const v of versions) {
        if (!applied.has(v)) { log('migration ' + v + ' is not applied: skipped'); continue; }
        await c.query(fs.readFileSync(path.join(dir, STEPS[v]), 'utf8').replace(/\r\n/g, '\n').replace(/\{\{schema\}\}/g, schema));
        done.push(v); log('rolled back migration ' + v);
      }
      await c.query('COMMIT');
    } catch (e) { try { await c.query('ROLLBACK'); } catch (_) { /* connection may be gone */ } throw e; }
  } finally { c.release(); }
  return { rolledBack: done };
}
module.exports = { rollback, STEPS };

if (require.main === module) {
  const { loadAccountsConfig } = require('../server/customers/config');
  const { createDb } = require('../server/db/pool');
  (async () => {
    const cfg = loadAccountsConfig(), arg = process.argv.find(a => /^--to=/.test(a)), idx = process.argv.indexOf('--to'), to = Number(arg ? arg.slice(5) : (idx > -1 ? process.argv[idx + 1] : NaN));
    if (cfg.walletEnv !== 'sandbox') { console.error('Refused: WALLET_ENV must be sandbox.'); process.exit(1); }
    if (!cfg.databaseUrl) { console.error('DATABASE_URL is not set.'); process.exit(1); }
    if (!process.argv.includes('--yes-delete-wallet-data')) { console.error('This permanently deletes sandbox wallet data in schema "' + cfg.schema + '".\nRun again with:  node tools/rollback-wallet-3b.js --to 2 --yes-delete-wallet-data'); process.exit(1); }
    const db = createDb({ url: cfg.databaseUrl, schema: cfg.schema, ssl: cfg.databaseSsl });
    try { const r = await rollback(db, { schema: cfg.schema, to, force: process.argv.includes('--force'), log: m => console.log(m) }); console.log(r.rolledBack.length ? 'Done. Rolled back: ' + r.rolledBack.join(', ') : 'Nothing to roll back.'); }
    catch (e) { console.error('Rollback failed: ' + e.message); process.exitCode = 1; } finally { await db.close(); }
  })();
}
