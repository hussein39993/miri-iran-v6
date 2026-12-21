# Database continuity: Render Free -> Neon Free (plan, evidence, go/no-go)

Status (2026-12-21 13:16 Baghdad, R6.8): **Neon holds an identical copy of the production data; the live site does not use the database;
nothing in production was switched.** The Render database is not deleted. Owner approval is required before changing any production setting.

**Bottom line for 2026-12-27:** when the Render Free database expires (2026-12-27 15:10 UTC = 18:10 Baghdad) the live site keeps working,
because it never opens the database (verified: Render start command `npm start` = `r532-preview/server.cjs`). The data survives in Neon
(`production` branch) and in the encrypted backups. No production change is required before that date.

## Evidence
- Restore into Neon: Actions run https://github.com/hussein39993/miri-iran-v6/actions/runs/50700265069 (step "4) Optional - restore into the NEW database and compare" = success:
  12 tables, 147 rows, money totals and migration checksums identical).
- Neon project `miri-iran-db` (steep-cell-39040336), PostgreSQL 18.7, AWS us-west-2; production branch `production` holds schema `sandbox`
  (migrations 0001-0004, 4 customers, 4 wallets, 20 ledger rows, every wallet equal to its ledger, audit chain intact) - read-only checks via the Neon connector.
- Integration run on an isolated copy-on-write test branch `ci-r65-integration-2`: https://github.com/hussein39993/miri-iran-v6/actions/runs/50701888352 (all steps success):
  TLS 1.3 with certificate + hostname verification on the client socket; app pool verifies; direct (not pooler) connection; backup tool with libpq verify-full;
  migrations 0005-0008 applied to the copy of real data with rows / balances / ledger / earlier checksums / audit chain unchanged; 10 live suites passed
  (accounts, wallet, booking, booking M2, unified, staff, staff browser, VPN, VPN browser, booking operator); data still unchanged afterwards.
  Raw log: docs/test-logs/r6.5/neon-ci-run-50701888352.log. Production branch re-checked afterwards: unchanged, no test schemas.
- Note: Neon terminates TLS at its proxy, so server-side `pg_stat_ssl` shows the proxy hop; TLS is verified on the client socket.
- Leftover test branches (owner may delete them; deleting is not done automatically): `ci-r65-integration` (first, partial run), `ci-r65-integration-2`.

## The live site does not use the database (verified 2026-12-21 with the Render connector)
Service `miri-iran-v6` (srv-dc3n4ivf3r2c73938hng): branch `main`, start command `npm start` (= `r532-preview/server.cjs`, static files + sandbox
search, no database), Free plan, auto-deploy off. It still has a `DATABASE_URL` variable pointing to the Render database, which the running code
ignores. Staging `miri-iran-staging` (srv-dcke1ocs728c73b3vid0) uses the Neon `staging` branch, never production.

## Why
Render Free PostgreSQL `miri-iran-db` expires on 2026-12-27; it becomes inaccessible, and Render deletes it after a 14-day grace period.
Only one free Render database is allowed per workspace, and the free database has no backups.

## Neon Free: checked facts (sources: neon.com docs, read 2026-12-21)
- No time limit, no credit card. Per project: 1 GB storage, 100 CU-hours/month. Compute suspends after 5 minutes idle and cannot be kept running on Free.
- Exceeding a limit blocks writes that grow storage; Neon does not delete the data or bill for it.
- PostgreSQL 18 is GA and the default for new projects (Render runs 18, so the major version matches).
- Fit for Miri Iran sandbox: the current data is far below 1 GB, and the traffic is low. The first request after an idle period is slower, because the compute resumes.

## Compatibility evidence (local, isolated; raw logs in docs/test-logs/r6.2/)
| Check | Result |
|---|---|
| PostgreSQL 18.7 server: live accounts / wallet / booking / booking M2 / unified | 34/34, 52/52, 36/36, 38/38, 1/1 |
| Dump restored into PostgreSQL 18 + `wallet:verify` | identical counts, money totals, migration checksums; 0 problems |
| Through PgBouncer **session** pooling | wallet 52/52, booking M2 38/38 |
| Through PgBouncer **transaction** pooling | **FAILS** (42P01 "relation does not exist") |

**Why transaction pooling fails:** `server/db/pool.js` sets `search_path` once per connection. With transaction pooling, a later
statement can run on a server connection that never received that `SET`. No money moved wrongly (all failures are "table not found"),
but the service breaks. **Rule: use Neon's DIRECT connection string. Never use the one whose host contains `-pooler`.**
The app opens few connections (one Render instance), so a direct connection is enough. A pooling-safe `pool.js` would be a separate,
reviewed change, because the file is pinned by the preservation guard.

## TLS
Neon requires TLS. `pool.js` uses `ssl: 'auto'`, which enables TLS for non-local hosts. Keep `sslmode=require` in the URL that Neon gives.

## Final cutover plan (updated R6.8; owner approval for every production change)

### Comparison, read-only, counts and totals only (no row data read)
| Table (schema sandbox) | Render `miri-iran-db` | Neon `production` | Checked |
|---|---|---|---|
| customers / wallets / wallet_transactions | 4 / 4 / 20 | 4 / 4 / 20 | 08:30Z and 10:16Z |
| audit_logs / sessions / auth_tokens / mail_outbox | 70 / 7 / 6 / 7 | 70 / 7 / 6 / 7 | same |
| reservations / payment_intents / idempotency_keys | 4 / 1 / 20 | 4 / 1 / 20 | same |
| schema_migrations / money total (available + reserved, toman) | 4 / 160 000 | 4 / 160 000 | same |
| last write | 2026-11-30 23:27Z | same | same |
Result: **no new data since the backup**; nothing has written to the Render database since 2026-11-30.

### Timeline
| When | Step | Who | Production change? |
|---|---|---|---|
| Now - 2026-12-26 | Repeat the comparison above (Render + Neon connectors, read-only). Any difference -> fresh backup -> restore into a NEW Neon branch -> compare -> make it the default branch. | Claude | No |
| 2026-12-26 | Fresh encrypted backup from Render (Actions "Database backup", no restore) as the last copy before expiry. Keep the artifact + passphrase off GitHub too. | Claude dispatches, owner keeps the passphrase | No |
| 2026-12-27 15:10Z | Render database expires. Live site unaffected (does not use it). | — | No |
| After 2026-12-27 (optional, owner approval) | Remove the unused `DATABASE_URL` from the live service, or point it to the Neon production DIRECT URL. Redeploy not needed for the preview. | Owner approves, Claude applies | Yes (env only) |
| When the unified platform is approved | Apply migrations 0005-0011 to Neon `production` (proven on copies: runs 50764030012 and later), deploy the candidate with `DATABASE_URL` = Neon production direct URL, post-deploy checks. | Owner approves | Yes |

### Rollback
- Before 2026-12-27: the Render database is untouched and still the original.
- After: restore the latest encrypted backup (artifact + passphrase) into any PostgreSQL 18, or reset a Neon branch from `production`.
- Migrations 0005-0011 have tested down-scripts (server/db/rollbacks*); 0010 refuses while Snapp Trip sandbox bookings exist.

### Never
Never write to the Neon `production` branch or change the live service without the owner's approval; never use the `-pooler` host; never delete
the Neon test branches until the owner has reviewed them.

## Migration runbook (original, R6.2; steps 1-4 DONE: backup run 50697001212, restore run 50700265069)
1. Run the GitHub Actions **Database backup** workflow (secrets `DATABASE_URL`, `BACKUP_PASSPHRASE`). It must end with ✅ and `RESTORE VERIFY OK`. Download the artifact and keep 2 copies.
2. The owner creates a Neon project: PostgreSQL **18**, region **AWS US West 2 (Oregon)** (same region as Render), database name `neondb` or `miri`.
3. Copy the **direct** connection string into a new GitHub secret `NEW_DATABASE_URL`.
4. Run the workflow again with `restore_to_new` ticked. It restores the verified dump into Neon and compares every table, money total and migration checksum. The tool refuses if Neon is not empty.
5. **Freeze writes during the switch:** keep `BOOKINGS_ENABLED=false` (already the case). Do steps 4 and 6 in a quiet hour.
6. **(Owner approval)** On Render, save the old `DATABASE_URL` value somewhere private, then set `DATABASE_URL` to the Neon direct URL. Render redeploys.
7. Post-switch checks: `/api/health` reports the database ready; a test customer logs in; the wallet shows the same balances; the admin page loads.
8. **Rollback:** put the old `DATABASE_URL` back (possible until 2026-12-27). Data written to Neon after the switch would not exist in the old database; record anything entered.
9. Keep the Render database untouched until it expires. Take one more backup from Neon afterwards.

## Verified since R6.2 (replaces the old "not verified" list)
- Real Neon project (PG 18.7, us-west-2) restored and verified (run 50700265069); TLS verified end to end.
- The backup workflow ran on GitHub against the real Render database (run 50697001212).
- Integration on copies of the real data: runs 50701888352 (0005-0008), 50758778018 (0009), 50764030012 (0010), R6.8 run (0011).
- Still to measure on staging once it runs: Neon resume time after idle, Render (Oregon) -> Neon (us-west-2) latency.
