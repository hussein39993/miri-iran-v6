'use strict';
// Read-only integrity check of every wallet against its ledger (balances, sequence numbers, reservations, pending deposits).
//   npm run wallet:verify          exit code 0 = everything agrees, 1 = a problem was found (the customer numbers are listed)
const { loadAccountsConfig } = require('../server/customers/config');
const { loadLedgerConfig } = require('../server/ledger/config');
const { createDb } = require('../server/db/pool');
const { repo } = require('../server/ledger/repo');
const { createLedgerService } = require('../server/ledger/service');
(async () => {
  const cfg = loadAccountsConfig(); if (!cfg.databaseUrl) { console.error('DATABASE_URL is not set.'); process.exit(1); }
  const db = createDb({ url: cfg.databaseUrl, schema: cfg.schema, ssl: cfg.databaseSsl }), svc = createLedgerService({ db, repo, cfg: loadLedgerConfig() });
  try {
    let after = null, wallets = 0, entries = 0; const problems = [];
    for (;;) { const r = await svc.verifyAll({ limit: 200, afterId: after }); wallets += r.walletsChecked; entries += r.ledgerEntriesChecked; problems.push(...r.problems); if (!r.nextAfter || r.walletsChecked < 200) break; after = r.nextAfter; }
    console.log(JSON.stringify({ ok: problems.length === 0, walletsChecked: wallets, ledgerEntriesChecked: entries, problems }, null, 2)); process.exitCode = problems.length ? 1 : 0;
  } catch (e) { console.error('Verification failed: ' + e.message); process.exitCode = 1; } finally { await db.close(); }
})();
