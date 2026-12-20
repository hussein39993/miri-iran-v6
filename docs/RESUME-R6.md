# RESUME POINT — R6 (for the next session / next account)

Last updated: 2026-12-21 (Asia/Baghdad). Branch: `r6-integration` = PR #2 head `c543b5c` + R6.1 commits (see `git log`).
Nothing was pushed or deployed by this session (no GitHub write access: the owner's GitHub account was not linked).

## Done and verified (raw logs: `docs/test-logs/r6.1/`)
1. PR #2 reviewed. Unified login: 16/16 (`npm run test:unified`, browser test really ran with Chrome; it is skipped when `CHROME_PATH` is unset — the likely cause of the earlier "15/16").
2. `test:unified-postgres` 1/1 on an isolated loopback database `miri_unified_qa`.
3. Live PostgreSQL: accounts 34/34, wallet 52/52, booking 36/36, booking M2 38/38.
4. Fixed a real deadlock in wallet-paid bookings + duplicate MockProvider references (see CHANGELOG R6.1).
5. Browser suites 09/10 failures were the environment (Playwright 1.49 vs Chrome 158), not code: with Playwright 1.66 they pass 25/25 and 17/17.
6. Preservation: PR #2 files pinned by SHA-256; 1 failure left = `.github/workflows/keep-warm.yml` never uploaded to GitHub (owner decision).
7. Backup tool + GitHub Actions workflow + Arabic guide `docs/DB-BACKUP-AR.md`; round trip verified locally.

## How to reproduce the test environment (Linux)
```
npm ci && npm i --no-save playwright@latest          # Chromium download may be blocked; use an installed Chrome:
export CHROME_PATH=/usr/bin/google-chrome MIRI_LOCAL_CHROME=1
node tools/run-all-tests.js
# isolated PostgreSQL: initdb + pg_ctl on port 5433, then per live suite a NEW empty database:
DATABASE_SSL=disable DATABASE_URL=postgres://postgres:x@127.0.0.1:5433/<fresh_db> node tests/live/test_booking_m2_live.js
```

## Waiting for the owner (blocking)
- Link GitHub (or upload the R6.1 package) so commits reach the repository.
- Run "Database backup" in GitHub Actions with secrets `DATABASE_URL`, `BACKUP_PASSPHRASE` — BEFORE 2026-12-27.
- Choose the database continuity option (Neon free recommended / new Render free / paid upgrade).
- keep-warm.yml: upload the original from the Stage 3A ZIP, or approve retiring that guard entry.
- Allow `hussein39993.github.io` and `miri-iran-v6.onrender.com` in Claude network settings if the assistant should check the live site.

## Not started in R6.1 (next, in this order)
1. Central admin panel completion (users/roles, bookings, wallets, rates, VPN, providers, reports, audit) — audit what PR #2 `server/ops/handler.js` already persists vs UI-only.
2. `npm run admin:provision` hardening review (tools/provision-admin.js) and operator runbook.
3. VPN CP7: wallet-paid orders + delivery design (sales stay disabled until a licensed provider exists).
4. Live booking (Charter724 / SnappTrip): needs official API docs + credentials + commercial contract. Only sandbox/mock until then.
5. Merge PR #2 + Render deployment: only after owner approval; `npm start` currently runs `r532-preview/server.cjs` (check Render start command before any change).
