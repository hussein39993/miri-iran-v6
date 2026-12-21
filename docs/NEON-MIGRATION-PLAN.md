# Database continuity: Render Free -> Neon Free (plan, evidence, go/no-go)

Status (2026-12-21, R6.5): **Neon project created and restored; integration verified; production NOT switched.** The Render database is not deleted.
Owner approval is required before switching any production setting.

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

## Important finding about the live site
`npm start` on `main` runs `r532-preview/server.cjs`, which serves static files and the sandbox search and does NOT open the database.
If the Render service uses that start command (not verifiable from here - the Render connector is not linked), the Render database expiry on 2026-12-27
does not stop the live site. The customer/wallet data is safe either way (Render backup + Neon copy).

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

## Final cutover plan (before 2026-12-27; owner approval required)

### Pre-check done 2026-12-21 ~08:30Z (read-only, Render + Neon connectors; counts only, no row data read)
| Table (schema sandbox) | Render DB `miri-iran-db` | Neon `production` branch |
|---|---|---|
| customers / wallets / wallet_transactions | 4 / 4 / 20 | 4 / 4 / 20 |
| audit_logs / customer_sessions / auth_tokens / mail_outbox | 70 / 7 / 6 / 7 | 70 / 7 / 6 / 7 |
| wallet_reservations / payment_intents / provider_events / idempotency_keys | 4 / 1 / 0 / 20 | 4 / 1 / 0 / 20 |
| schema_migrations | 4 | 4 |
| last write (audit / customer / transaction) | 2026-11-30 23:27Z / 20:21Z / 23:27Z | same |
Result: **no new data since the backup**; nothing has written to the Render DB since 2026-11-30. The live service (`npm start`, preview) does not use it.
Render DB `miri-iran-db` (dpg-dc4pqpp7lnhs739dt98g-a, PG 18, Free) expires **2026-12-27 15:10Z**. Neon production branch: still migrations 1-4, only schema `sandbox`.
Repeat this comparison (step 2) right before the switch.
1. Owner (or the Render connector) confirms the live service's Start Command and whether any service still writes to the Render database.
2. Fresh backup from Render (Actions "Database backup", no restore). Compare its manifest with the Neon production branch (rows, balances, ledger, migration checksums).
   - identical -> nothing to sync; - different (new writes since 2026-12-21 00:21Z) -> restore the fresh dump into a NEW Neon branch, verify it, and make that the default branch.
3. Apply migrations 0005-0008 on the Neon production branch only when the unified app is approved for deployment (they were proven on a copy in run 50701888352).
4. Point the service's DATABASE_URL to the Neon DIRECT URL (never `-pooler`), keep `sslmode=require` (the app verifies certificates), redeploy, run post-deploy checks.
5. Rollback: until 2026-12-27 put the old Render URL back; afterwards restore the latest encrypted backup (artifact + passphrase) into any PostgreSQL 18.
6. Keep the encrypted backups (GitHub artifacts 90 days + owner's off-GitHub copies).

## Migration runbook (original)
1. Run the GitHub Actions **Database backup** workflow (secrets `DATABASE_URL`, `BACKUP_PASSPHRASE`). It must end with ✅ and `RESTORE VERIFY OK`. Download the artifact and keep 2 copies.
2. The owner creates a Neon project: PostgreSQL **18**, region **AWS US West 2 (Oregon)** (same region as Render), database name `neondb` or `miri`.
3. Copy the **direct** connection string into a new GitHub secret `NEW_DATABASE_URL`.
4. Run the workflow again with `restore_to_new` ticked. It restores the verified dump into Neon and compares every table, money total and migration checksum. The tool refuses if Neon is not empty.
5. **Freeze writes during the switch:** keep `BOOKINGS_ENABLED=false` (already the case). Do steps 4 and 6 in a quiet hour.
6. **(Owner approval)** On Render, save the old `DATABASE_URL` value somewhere private, then set `DATABASE_URL` to the Neon direct URL. Render redeploys.
7. Post-switch checks: `/api/health` reports the database ready; a test customer logs in; the wallet shows the same balances; the admin page loads.
8. **Rollback:** put the old `DATABASE_URL` back (possible until 2026-12-27). Data written to Neon after the switch would not exist in the old database; record anything entered.
9. Keep the Render database untouched until it expires. Take one more backup from Neon afterwards.

## Not verified here (needs owner accounts)
- A real Neon project, its latency from Render (Oregon to Oregon), and its resume time after idle.
- The workflow run on GitHub against the real Render database.
