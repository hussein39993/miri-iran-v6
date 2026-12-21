# RESUME POINT — R6 (for the next session / next account)

Last updated: 2026-12-21 (Asia/Baghdad), after R6.5. **GitHub write access works** (owner linked GitHub): push with `git -c push.negotiate=true push origin HEAD:refs/heads/unified-admin-sandbox-candidate-20261221` (fast-forward only, never force).
main = 599e996 (backup workflow + TLS fix only). PR #2 branch = latest R6.x work.
Branches (local; shipped as `R6.2.bundle`):
- `r6-integration` = PR #2 head `c543b5c` + R6.1 (0701668, 44a073f, ceafa8c, 10ab9fa) + R6.2 commits. Target: PR #2 branch `unified-admin-sandbox-candidate-20261221` (fast-forward, no force push).
- `backup-workflow` = `main` `955e86d` + one commit with only the backup tool/workflow/docs (`f4e979f`; refresh it from r6-integration before pushing). Target: merge to `main` (workflow_dispatch needs the file on the default branch).

## Verified (raw logs: docs/test-logs/r6.1, docs/test-logs/r6.2)
- test:all 23/23 suites, 0 skipped (R6.3). keep-warm retired (owner-approved). Live PG18: accounts, wallet, booking, booking M2, unified, staff, staff browser (Chrome) all pass.
- PostgreSQL 18.7 live: accounts 34/34, wallet 52/52, booking 36/36, booking M2 38/38, unified-postgres 1/1.
- Backup round trip (counts, money totals, migration checksums) on PG16 and into PG18; refusal cases; encryption.
- Security fixed: X-Forwarded-For spoofing (lockout bypass); CP4-B boolean confirmation; allowlist expansion guard.

## Owner actions (blocking)
1. Link GitHub to Claude (claude.ai connectors -> GitHub) so the assistant can push both branches itself.
2. Add GitHub secrets `DATABASE_URL` (Render External URL) and `BACKUP_PASSPHRASE` (>= 24 chars) — then the assistant or owner runs "Database backup". **Before 2026-12-27.**
3. Create a Neon Free project (PostgreSQL 18, AWS US West 2 Oregon) and add its DIRECT URL as secret `NEW_DATABASE_URL`.
4. Approve or reject docs/KEEP-WARM-DECISION.md.
5. Optional: allow hosts `hussein39993.github.io`, `miri-iran-v6.onrender.com` in Claude network settings for live checks.

## Reproduce the environment (Linux)
```
npm ci && npm i --no-save playwright@1.66.1
export CHROME_PATH=/usr/bin/google-chrome MIRI_LOCAL_CHROME=1
# PostgreSQL 18: npm i --no-save @embedded-postgres/linux-x64@18.7.0-beta.19 ; initdb + pg_ctl -o '-p 5434'
node tools/run-all-tests.js
DATABASE_SSL=disable DATABASE_URL=postgres://postgres:x@127.0.0.1:5434/<fresh_db> node tests/live/test_booking_m2_live.js
```

## Next work, in order
1. DONE R6.3-R6.5: roles/MFA/admin; VPN sandbox orders; booking operator resolution; real backup (run 50697001212); Neon restore (run 50700265069);
   Neon integration on test branch (run 50701888352). Neon connector is linked (project steep-cell-39040336; never write to branch `production` without owner approval).
2. Re-run Neon CI: push the PR #2 head to `ci/neon-integration` (ci/neon-target.json names the test endpoint). Create a fresh branch for a clean run.
3. BLOCKED on owner: Render staging (docs/RENDER-STAGING.md) - needs the Render connector or the owner's dashboard; confirm the live Start Command.
4. Next code: hotel management (no provider), customer notifications (booking/VPN outcomes), reports, AR/FA/EN + mobile pass on new admin/VPN screens.
5. Cutover before 2026-12-27: docs/NEON-MIGRATION-PLAN.md "Final cutover plan" (owner approval).
6. Local test DBs: /home/claude/pgup.sh.
