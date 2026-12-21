# R7.0 production rollout + rollback (ready, NOT executed: needs the owner's scope decision)

Current production (verified 2026-12-21 19:50Z via connectors, read-only):
- Render `miri-iran-v6` (srv-dc3n4ivf3r2c73938hng): branch `release/accounts-only-r69`, commit 45ab81f, start `npm run start:owner` (owner-only), Free, auto-deploy off.
- Neon `production` (br-bitter-credit-bfi768gp), schema `sandbox`: migrations 0001-0011; 4 customers, 4 wallets, 20 transactions, balances 160 000 toman; audit chain 70 rows.

## Why nothing was deployed in R7.0
`server/owner-release.js` refuses to start while a migration is pending, so R7.0 needs 0012 (telecom) and 0013 (taxi) on production first.
In owner-only mode every new R7.0 route is denied anyway (tested in `tests/live/test_r70_services_live.js`), so deploying now would change the
production database without giving the owner any new function. The owner chooses the scope first:

| Option | What becomes usable on the main site | Extra requirement |
|---|---|---|
| A. Keep owner-only (R6.9) | nothing new | none |
| B. Owner-only + owner write actions | owner manages prices, catalogue, commissions, staff, bookings in the panel | owner-release guard allow-list update (code ready to write + test) |
| C. Open sign-up for customers/staff/agents, bookings stay simulated, money stays sandbox | accounts, unified login, simulated bookings, sandbox wallet | **real e-mail sending** (verification/reset) — blocker 8; privacy notice |

## Runbook (for the chosen option)
1. `npm run test:all`, all PostgreSQL 18 live suites, Neon integration run on a copy of production: must be green (R7.0: green, see docs/test-logs/r7.0).
2. **Backup**: Actions "Database backup" (Neon production, read-only, restore-compare) -> keep the encrypted artifact + passphrase. Record the run id.
3. Read-only count snapshot of production (customers, wallets, transactions, balances, audit rows).
4. Apply ONLY 0012 + 0013 to Neon production (additive: new tables + inactive, unpriced catalogue rows) with `tools/migrate-ops.js`; compare counts again (must be identical for old tables).
5. Push the release commit to a new branch `release/r7.0`, point Render `miri-iran-v6` to it (start command unchanged for option A/B), Manual Deploy.
6. Post-deploy: `/api/health` (mode owner-only, database ready), owner sign-in with MFA, panel loads, every denied route still 403 (`ownerReleaseAccess`).

## Rollback (each step undoable)
- App: Render -> point the service back to `release/accounts-only-r69` commit 45ab81f -> Manual Deploy (previous build). The R6.9 code ignores the new tables.
- Database: 0012/0013 rollbacks (`server/db/rollbacks-ops/0012_*.down.sql`, `0013_*.down.sql`) refuse while orders/requests exist and otherwise drop only the new tables.
- Full restore: the backup from step 2 into a new Neon branch -> compare -> make it the default branch.

## Backup secret after the Neon password change
GitHub -> Settings -> Secrets and variables -> Actions: update **`NEW_DATABASE_URL`** (direct Neon production URL, not `-pooler`, `sslmode=verify-full`).
`BACKUP_PASSPHRASE` stays the same. The Neon CI workflows derive the test-branch URLs from `NEW_DATABASE_URL`; if the test branches keep the old
password, they need their own credentials (Neon -> branch -> Reset password) — the R7.0 runs on 2026-12-21 still succeeded with the current secret.
