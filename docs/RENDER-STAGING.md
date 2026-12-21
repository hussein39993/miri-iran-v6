# Render staging for the unified platform (R6.5) — prepared, not created

Why not created yet: the Render connector is not linked in this session and creating a service needs the owner's Render account.
Nothing here changes the live service.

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
`SESSION_PEPPER` (64 random hex), `WALLET_ADMIN_USER` / `WALLET_ADMIN_PASSWORD_HASH` / `WALLET_ADMIN_SECRET` (from `npm run admin:provision`, WSL/Linux/macOS),
`WALLET_ADMIN_TOTP_SECRET` (from `npm run make:owner-totp`), `DATABASE_URL` = DIRECT URL of a dedicated Neon branch `staging` (never the production branch).

## Database for staging
Use a Neon branch `staging` (copy of production data) and schema `sandbox_staging` (empty, isolated). Apply migrations explicitly:
`npm run db:migrate`, `npm run db:migrate-3c`, `npm run db:migrate-ops` with `DB_SCHEMA=sandbox_staging`, `WALLET_ENV=sandbox`, `CONFIRM_SANDBOX_OPS_MIGRATION=yes`.

## Acceptance on staging (manual + scripted)
Owner sign-in with code; create Admin, Employee, Agent (each signs in with its own code); customer sign-up/verify/sign-in; permissions per role;
revoke sessions; VPN sandbox order + owner refund; stuck booking resolution; wallet totals unchanged; mobile + desktop in AR/FA/EN.
