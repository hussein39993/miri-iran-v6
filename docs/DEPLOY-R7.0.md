# R7.0 deployment record (owner approval 2026-12-22, option B)

| Step | Evidence |
|---|---|
| Code | commit `460a31b` (branch `r7.0`), fast-forwarded onto `release/accounts-only-r69` (was `45ab81f`; no force push) |
| Local tests | `test:all` 29/29 PASS; PostgreSQL 18 live suites incl. `test_owner_admin_live.js` (API + real browser panel) PASS |
| Neon CI on a production copy | run 50905897565 SUCCESS (migrations 1-13, existing data unchanged, all live suites) |
| Backup before production change | run 50908704628: `miri-db-2026-12-21T21-57-22Z` 30 tables / 197 rows, restore-verify identical, AES-256 artifact sha256 `4d5a55f2...616e`, kept 90 days |
| Migration | same run: only 0012 + 0013 applied; new tables telecom_products, telecom_orders, telecom_order_events, taxi_requests; COMPARE OK (rows, balances, ledger, checksums, audit chain unchanged) |
| Render | service `miri-iran-v6`, deploy `dep-dckq240n74is73bh2ueg`, env added: OWNER_ADMIN_WRITES=yes, WALLET_ADMIN_MONEY_OPS=true, TELECOM_ORDERS_MODE=off, MAIL_DELIVERY=off |
| After deploy | `/api/health` build owner-admin-r70, database ready, bookings/payments/VPN sales false; admin routes 401 without owner session; sign-up, customer login, recovery, bookings, top-up, taxi, VPN orders 403; owner credentials and MFA unchanged |

## Rollback
1. Fastest: Render dashboard -> miri-iran-v6 -> Events -> previous deploy (commit 45ab81f) -> Rollback. 45ab81f ignores the extra migrations (checked: it only refuses *pending* or *changed* ones).
2. Set OWNER_ADMIN_WRITES=no and WALLET_ADMIN_MONEY_OPS=false (the new code then behaves exactly like R6.9 read-only).
3. Database (only if needed): run `server/db/rollbacks-ops/0013` then `0012` (drops only the four new tables) or restore the encrypted artifact of run 50908704628.

## Option C (later): real e-mail
Create a free Brevo or Resend account, verify the sender domain/address, then in Render set MAIL_API_KEY and MAIL_FROM (owner enters them; never in chat).
MAIL_DELIVERY=brevo|resend is accepted only when customer accounts are opened (the owner-only guard refuses it now).

## R7.0 final stage (2026-12-22): option C prepared, production unchanged in scope
| Step | Evidence |
|---|---|
| Code | commit `9d69883` fast-forwarded onto `release/accounts-only-r69` (no force push); no new migrations |
| Tests | test:all 30/30; PostgreSQL 18 live 19/19 (`docs/test-logs/r7.1/RESULTS.txt`); Neon CI on a production copy run 50919128083 SUCCESS |
| Render | deploy `dep-dckr51k0916s73bma1o0`; settings unchanged (ACCOUNTS_MODE absent = owner, MAIL_DELIVERY off) |
| After deploy | `/api/health`: owner-admin-r70, accounts owner, payments/bookings/VPN sales false; sign-up, customer sign-in, reset, all commerce 403; admin and mail card need the owner session (401 without); no warnings or errors in the logs; trilingual top notice served |
| Rollback | Render -> previous deploy (`460a31b`, or `45ab81f` for R6.9); database untouched by this stage |
