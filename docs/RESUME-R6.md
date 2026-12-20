# RESUME POINT — R6 (for the next session / next account)

Last updated: 2026-12-21 (Asia/Baghdad). **Nothing pushed:** the owner's GitHub account is not linked to Claude.
Branches (local; shipped as `R6.2.bundle`):
- `r6-integration` = PR #2 head `c543b5c` + R6.1 (0701668, 44a073f, ceafa8c, 10ab9fa) + R6.2 commits. Target: PR #2 branch `unified-admin-sandbox-candidate-20261221` (fast-forward, no force push).
- `backup-workflow` = `main` `955e86d` + one commit with only the backup tool/workflow/docs (`f4e979f`; refresh it from r6-integration before pushing). Target: merge to `main` (workflow_dispatch needs the file on the default branch).

## Verified (raw logs: docs/test-logs/r6.1, docs/test-logs/r6.2)
- test:all 21/22 suites (only failure: preservation 1/157 = keep-warm.yml, owner decision). Suites 17-22: 13+3+4+11+4+6 tests, 0 skipped.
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

## Next work, in order (not started)
1. Central admin panel: today `server/ops/handler.js` has 3 routes (read-only operations summary, VPN catalogue GET/POST with audit). Missing with DB + tests: user/role management, staff/agent roles, booking actions, wallet/transaction screens in the unified panel, provider status, reports, notifications, system health.
2. VPN CP7: orders table + wallet reservation/capture with idempotency (reuse booking pattern), delivery outbox, admin order screen; sales flag stays false.
3. Live booking: Charter724/SnappTrip need official docs, credentials and contract; keep MockProvider clearly labelled sandbox.
4. Go/No-Go for PR #2 merge + Render: check Render start command (`npm start` runs r532-preview/server.cjs), env vars (WALLET_ADMIN_*, SESSION_PEPPER, DATABASE_URL direct), admin provisioning, rollback = redeploy previous commit + old DATABASE_URL.
