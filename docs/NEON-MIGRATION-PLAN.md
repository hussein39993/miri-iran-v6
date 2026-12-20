# Database continuity: Render Free -> Neon Free (plan, evidence, go/no-go)

Status: **prepared, not executed.** Production `DATABASE_URL` is unchanged. The Render database is not deleted.
Owner approval is required before step 6 (switching production).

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

## Migration runbook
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
