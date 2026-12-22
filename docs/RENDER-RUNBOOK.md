# Render runbook: Miri Iran (R7.1)

## Service
- `miri-iran-v6` (srv-dc3n4ivf3r2c73938hng), **Free plan**, region Oregon, branch `release/accounts-only-r69`, auto-deploy **off**.
- Build `npm ci`. Start `npm run start:owner` (`server/owner-release.js`). The server **refuses to start** when:
  - a setting breaks the owner-only guard;
  - a migration is pending;
  - owner MFA is not ready.

  A bad configuration therefore never serves traffic, and the previous deploy keeps running.
- Database: Neon project `steep-cell-39040336`, production branch `br-bitter-credit-bfi768gp`, direct endpoint `ep-silent-surf-bf0uqfrv` (TLS verify-full), schema `sandbox`.
- Measured (Render metrics, 15–22 Dec 2026): memory 80–95 MB of the 512 MB limit; no `server_failed`, out-of-memory or suspension events. The 3 failed deploys on 21 Dec were the guard refusing an incomplete R6.9 configuration, as designed.

## Free-plan risks (no payment made)
| Risk | Effect | Mitigation |
|---|---|---|
| Spin-down after ~15 min without traffic | first request takes ~30–60 s | acceptable for testing; before commercial launch move to a paid instance (owner decision) |
| 750 free instance-hours per workspace per month | one always-on service ≈ 744 h | `miri-iran-staging` has never started (no keys) and uses no hours; keep it stopped |
| Free outbound bandwidth 100 GB/month | far above current use | watch Render → Metrics |
| No SLA on Free | no uptime guarantee | commercial launch needs a paid plan |

## Environment variables (names only; values are entered by the owner in Render, never in chat or Git)
Required:
- **Release guard:** OWNER_ONLY_RELEASE, RENDER (set by Render), FRONTEND_URL
- **Database:** DATABASE_URL, DB_SCHEMA=sandbox, DATABASE_SSL=auto, DB_AUTO_MIGRATE=false
- **Keys:** SESSION_PEPPER, BOOKING_PII_KEY, WALLET_ADMIN_SECRET
- **Owner account:** WALLET_ADMIN_USER, WALLET_ADMIN_PASSWORD_HASH, WALLET_ADMIN_TOTP_SECRET
- **Wallet and payments:** WALLET_ENV=sandbox, WALLET_PAYMENT_PROVIDER=sandbox, ALLOW_LIVE_TRANSACTIONS=false, WALLET_SANDBOX_SELF_DEPOSIT=false
- **Mail:** MAIL_MODE=sandbox, MAIL_LOG_LINKS=false
- **Orders:** VPN_ORDERS_MODE=off

R7.0/R7.1 switches:
- **Owner tools:** OWNER_ADMIN_WRITES=yes, WALLET_ADMIN_MONEY_OPS=true (owner sandbox deposits)
- **Accounts:** ACCOUNTS_MODE=test, ACCOUNTS_TEST_EMAILS (max 10 addresses)
- **Real e-mail:** MAIL_DELIVERY=resend, MAIL_API_KEY, MAIL_FROM, MAIL_TEST_TO
- **Test bookings** (simulated, listed accounts only):
  - TEST_COMMERCE=yes
  - BOOKINGS_ENABLED=true
  - BOOKING_MODE=snapptrip_sandbox
  - SNAPPTRIP_TRANSPORT=simulator
  - SNAPPTRIP_SIM_VARIETY=yes
  - TELECOM_ORDERS_MODE=sandbox
- **Event e-mails:** EVENT_MAIL=on, ADMIN_ALERT_EMAIL (optional; must be one of the listed addresses while the Resend test sender is used)

Present but unused: CHARTER724_* (Charter724 excluded by the owner), SNAPPTRIP_* sandbox keys (not used while the transport is `simulator`), UPSTASH_* (rate-limit store).

## Health checks and monitoring
- `GET /api/health` returns `ok`, build `owner-admin-r70`, accounts mode, `mail` (real/sandbox), `testBookings`, and `database: ready`, with `payments: false` and `productionBookings: false`.
- `GET /api/health/wallet`: wallet status (sandbox, no real payments).
- Admin panel → "حالة النظام", "سجل العمليات", "البريد الإلكتروني" (sent/failed/skipped counters).
- Render → Logs: filter `level:error`. Render → Events: `server_failed`, `deploy_ended`.

## Safe restart and rollback
1. **Restart:** Render → Manual Deploy → "Deploy latest commit" (same commit). The guard re-checks everything before serving.
2. **Roll back code:** Render → Events → previous successful deploy → **Rollback**. Known good versions:
   - `9d69883` (R7.0 final);
   - `460a31b` (R7.0);
   - `45ab81f` (R6.9).

   Older code ignores newer applied migrations, because it refuses only *pending* or *changed* ones.
3. **Turn a feature off without code:**
   - set TEST_COMMERCE=no and BOOKINGS_ENABLED=false (bookings closed);
   - set ACCOUNTS_MODE=owner (only the owner signs in);
   - set MAIL_DELIVERY=off.
4. **Database:**
   - `server/db/rollbacks-ops/0014…down.sql` refuses once owner data exists;
   - otherwise restore the encrypted backup artifact of the migration run (GitHub Actions, 90 days) with `tools/db-backup.js restore`.

## Moving hosting later (Neon and GitHub stay)
1. New host: Node 22, `npm ci`, start `npm run start:owner`, the same environment variables.
2. `RENDER=true` and FRONTEND_URL are checked by the guard. Change the guard's approved origin in code when the domain or host changes (one commit with tests).
3. Point DNS to the new host. Keep Render running until health is green on the new host, then stop it.
4. Backups keep running from GitHub Actions (`db-backup`, secret `NEW_DATABASE_URL`); nothing depends on Render.
