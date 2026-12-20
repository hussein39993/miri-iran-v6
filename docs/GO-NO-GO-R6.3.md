# Go / No-Go — merging PR #2 and deploying the unified platform to Render (R6.3)

**Decision: NO-GO for commercial deployment today.** GO for: merging the backup workflow alone (owner-approved), and preparing a sandbox staging run.

| Gate | Status | Evidence / blocker |
|---|---|---|
| Automated tests | ✅ 23/23 suites, 0 skipped; PG18 live suites all pass | docs/test-logs/r6.3/ |
| Security fixes kept | ✅ X-Forwarded-For (CF-Connecting-IP first), confirmLargeChange boolean, allowlist guard, deadlock, unique refs | suites 15,16,19,20,21 + live |
| Roles + MFA + revocation | ✅ server-side, PG18 live + Chrome test, mutation-checked | test_staff_live, test_staff_browser_live |
| Real database backup | ❌ not run | needs GitHub write access + secrets DATABASE_URL, BACKUP_PASSPHRASE |
| Database continuity | ❌ Render Free expires 2026-12-27 | Neon project not created (owner account) |
| Owner MFA configured | ❌ | WALLET_ADMIN_TOTP_SECRET not set (docs/OWNER-MFA-AR.md) |
| Admin account provisioning on Windows | ⚠️ | tools/provision-admin.js refuses Windows (needs WSL) — owner can use WSL or a Linux/macOS machine |
| Render start command | ❌ unchanged | `npm start` runs r532-preview/server.cjs; the unified app needs `node server/candidate.js` + migrations (core, 3c, ops) |
| Live booking / payments / VPN sales | ❌ by design | docs/PROVIDER-REQUIREMENTS.md |
| Local tests prove production | ❌ | no run against the real Render DB, Neon or Render runtime yet |

## Staging plan (after the blockers above), no cost
1. Backup + verified restore (GitHub Actions). 2. Neon Free project (PG18, direct URL), restore, run `wallet:verify`.
3. A **second** Render free web service for staging (the current one keeps serving the preview), start command `node server/candidate.js`,
   env: `CANDIDATE_CONFIRM_ISOLATED_DATABASE=yes`, `DB_SCHEMA=sandbox_staging`, `WALLET_ENV=sandbox`, `MAIL_MODE=sandbox`, `BOOKINGS_ENABLED=false`,
   `ALLOW_LIVE_TRANSACTIONS=false`, `DB_AUTO_MIGRATE=false`, `WALLET_ADMIN_MONEY_OPS=false`, `WALLET_SANDBOX_SELF_DEPOSIT=false`, owner `WALLET_ADMIN_*`
   + `WALLET_ADMIN_TOTP_SECRET`, `SESSION_PEPPER`, Neon `DATABASE_URL`. Migrations run explicitly (`db:migrate`, `db:migrate-3c`, `db:migrate-ops`).
   Note: Render free gives 750 instance hours per workspace per month; two always-on services would exceed it — the staging service sleeps when idle.
4. Post-deploy checks: owner sign-in with code, create one employee, employee sign-in, permissions, revoke, customer sign-up/sign-in.
5. Rollback: the production service is untouched; staging can be deleted. For a later production switch: redeploy the previous commit and restore the previous env values.
