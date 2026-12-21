# Render staging for the unified platform

## Status (R6.6, 2026-12-21)
- CREATED via the Render connector: service `miri-iran-staging` (srv-dcke1ocs728c73b3vid0), https://miri-iran-staging.onrender.com
  Free plan, Oregon (same AWS region as Neon us-west-2), branch `unified-admin-sandbox-candidate-20261221`, Auto-Deploy OFF,
  build `npm ci --no-audit --no-fund`, start `npm run start:candidate`, health check `/api/health`.
- Non-secret settings were set by Claude (list below). The secrets are entered by the owner in the Render dashboard only.
- The live service `miri-iran-v6` (srv-dc3n4ivf3r2c73938hng, branch main, `npm start`) was NOT changed.
- Database: Neon branch `staging`, schema `sandbox_staging` (empty, migrations 0001-0009, run 50758778032).
  The same branch also holds schema `sandbox` (copy of production data, 0001-0009) for the cutover rehearsal; the staging app never uses it.
- Until the secrets are set, the candidate refuses to start ("failed readiness checks") - by design.

## Secrets the owner enters (Render -> miri-iran-staging -> Environment)
1. `DATABASE_URL` = Neon console -> branch `staging` -> Connect -> connection pooling OFF (direct host, no `-pooler`).
2. The 6 lines from `npm.cmd run admin:provision` (Windows supported): `WALLET_ADMIN_USER`, `WALLET_ADMIN_PASSWORD_HASH`,
   `WALLET_ADMIN_SECRET`, `WALLET_ADMIN_TOTP_SECRET`, `WALLET_ADMIN_SESSION_MIN`, `SESSION_PEPPER`. Then delete the private file.
3. Save, then Manual Deploy -> Deploy latest commit.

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
