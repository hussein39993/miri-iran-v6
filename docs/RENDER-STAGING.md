# Render staging for the unified platform (updated R6.8)

## Status (R6.8, 2026-12-21)
- CREATED via the Render connector: service `miri-iran-staging` (srv-dcke1ocs728c73b3vid0), https://miri-iran-staging.onrender.com
  Free plan, Oregon (same AWS region as Neon us-west-2), branch `unified-admin-sandbox-candidate-20261221`, Auto-Deploy OFF,
  build `npm ci --no-audit --no-fund`, start `npm run start:candidate`, health check `/api/health`.
- Non-secret settings were set by Claude (list below). The secrets are entered by the owner in the Render dashboard only.
- The live service `miri-iran-v6` (srv-dc3n4ivf3r2c73938hng, branch main, `npm start`) was NOT changed.
- Database: Neon branch `staging`, schema `sandbox_staging` (app; migrations 0001-0011 applied by `neon-staging.yml`).
  The same branch also holds schema `sandbox` (copy of production data, 0001-0011) for the cutover rehearsal; the staging app never uses it.
- Until the secrets are set, the candidate refuses to start ("failed readiness checks") - by design.

## Secrets the owner enters (R6.8: one paste)
1. On Windows, in the project folder (branch `unified-admin-sandbox-candidate-20261221`): `node tools/provision-admin.js`.
   It asks for a username, a password (twice, hidden) and, optionally, the Neon `staging` link (hidden; production and `-pooler` links are refused).
   It shows the MFA key once and writes a private file with 8 lines: `WALLET_ADMIN_USER`, `WALLET_ADMIN_PASSWORD_HASH`, `WALLET_ADMIN_SECRET`,
   `WALLET_ADMIN_TOTP_SECRET`, `WALLET_ADMIN_SESSION_MIN`, `SESSION_PEPPER`, `BOOKING_PII_KEY`, `DATABASE_URL`.
2. Render -> `miri-iran-staging` -> Environment -> **Add from .env** -> paste all lines -> Save -> Manual Deploy. Then delete the file.

## Staging test switch (set by Claude, non-secret, R6.8)
`CANDIDATE_STAGING_TESTS=yes`, `BOOKINGS_ENABLED=true`, `BOOKING_MODE=snapptrip_sandbox`, `SNAPPTRIP_TRANSPORT=simulator`, `WALLET_ADMIN_MONEY_OPS=true`,
`BOOKING_PLATFORM_FEE_TYPE=percent`, `BOOKING_PLATFORM_FEE_BPS=200` (the owner can change the commission in the admin panel).
What it allows, and nothing more (`server/candidate-guard.js`, `tests/test_candidate_guard.js`): flight bookings against the Snapp Trip SIMULATOR
(fictional offers, labelled), and the owner adding SANDBOX test money to wallets. Still refused: live transactions, customer self-deposit, implicit
migrations, any real provider transport, Snapp Trip production, any non-sandbox wallet or mail.

## Free plan facts (checked 2026-12-21, render.com/docs/free)
- 750 free instance hours per workspace per month; free web services sleep after ~15 minutes idle and wake on the next request.
- A second free web service is allowed; the live preview + staging share the 750 hours (both sleep when idle). No paid feature is used.

## Service settings (Render dashboard -> New -> Web Service -> this repository)
| Setting | Value |
|---|---|
| Branch | `unified-admin-sandbox-candidate-20261221` (PR #2) |
| Build command | `npm ci` |
| Start command | `npm run start:candidate` |
| Instance type | Free |
| Auto-deploy | Off (deploy manually after each verified stage) |

Environment (Render -> Environment; never in GitHub):
`CANDIDATE_CONFIRM_ISOLATED_DATABASE=yes`, `DB_SCHEMA=sandbox_staging`, `WALLET_ENV=sandbox`, `MAIL_MODE=sandbox`, `BOOKINGS_ENABLED=false`,
`ALLOW_LIVE_TRANSACTIONS=false`, `DB_AUTO_MIGRATE=false`, `WALLET_ADMIN_MONEY_OPS=false`, `WALLET_SANDBOX_SELF_DEPOSIT=false`, `VPN_ORDERS_MODE=sandbox`,
`SESSION_PEPPER`, `WALLET_ADMIN_USER` / `WALLET_ADMIN_PASSWORD_HASH` / `WALLET_ADMIN_SECRET` / `WALLET_ADMIN_TOTP_SECRET` (all from `npm.cmd run admin:provision`), `DATABASE_URL` = DIRECT URL of a dedicated Neon branch `staging` (never the production branch).

## Database for staging
Use a Neon branch `staging` (copy of production data) and schema `sandbox_staging` (empty, isolated). Migrations are applied by `.github/workflows/neon-staging.yml` (push to `ci/neon-staging`); manually:
`npm run db:migrate`, `npm run db:migrate-3c`, `npm run db:migrate-ops` with `DB_SCHEMA=sandbox_staging`, `WALLET_ENV=sandbox`, `CONFIRM_SANDBOX_OPS_MIGRATION=yes`.

## Acceptance on staging (manual + scripted)
Owner sign-in with code; create Admin, Employee, Agent (each signs in with its own code); customer sign-up/verify/sign-in; permissions per role;
revoke sessions; VPN sandbox order + owner refund; stuck booking resolution; wallet totals unchanged; mobile + desktop in AR/FA/EN.
