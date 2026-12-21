# Go / No-Go — R6.8 (2026-12-21)

**Decision: NO-GO for commercial deployment and for merging PR #2 today.**
**GO for:** the free Render staging service (created, sandbox only) and owner acceptance testing on it.
Replaces docs/GO-NO-GO-R6.7.md, R6.6 and R6.3 (kept for history). Owner decision 2026-12-21: Snapp Trip primary provider, Charter724 excluded.

## Gates
| Gate | Status | Evidence |
|---|---|---|
| Automated tests | ✅ test:all 25/25, 0 skipped | docs/test-logs/r6.8/test-all.log |
| Live PostgreSQL 18 suites (14) | ✅ all pass, incl. platform E2E browser (owner MFA, all cards, roles, phone booking, cancel) | docs/test-logs/r6.8/pg18-*.log |
| Neon integration (copy of real data, test branch) | ✅ run 50778475984: 0011 + 14 live suites incl. E2E browser, existing data unchanged | docs/test-logs/r6.8/ |
| Real database backup | ✅ resolved: run 50697001212, encrypted artifact kept until 2027-03-21 | docs/DB-BACKUP-AR.md |
| Database continuity (Render DB expires 2026-12-27) | ✅ resolved: Neon project restored (run 50700265069); live site does not use the DB | docs/NEON-MIGRATION-PLAN.md |
| Staging database | ✅ Neon branch `staging`, schema `sandbox_staging` migrated 1-11; data copy unchanged | run 50778475385 |
| Owner MFA tooling + Windows provisioning | ✅ resolved: `npm.cmd run admin:provision` works on Windows, generates MFA key + SESSION_PEPPER | tests/test_admin_provision.js |
| Render staging service | ⏳ created, test switch set (simulated bookings + owner test funds only); waits for the owner's one-paste secrets | docs/RENDER-STAGING.md |
| Role sign-in ON RENDER (Admin, Employee, Agent, Customer + booking) | ⏳ tool ready and rehearsed (all PASS locally with the real startup); runs on Render via `staging-roles.yml` once secrets are in; Super Admin checked by the owner | tools/staging-roles-check.js |
| Hotels / notifications / reports | ✅ assisted hotel requests (no payment), notifications for hotel/VPN/booking, reports | test_hotels_live, test_hotels_browser_live |
| Mobile + desktop, AR/FA/EN | ✅ for the new screens (390px phone, rtl/ltr, no overflow) | docs/test-logs/r6.6/screens |
| Charter724 | — excluded by owner decision 2026-12-21 | code kept, unused; `BOOKING_MODE=charter724` refused |
| Snapp Trip flights (sandbox code path) | ✅ search, price re-check, book, issue, inquiry, penalty, cancel, wallet, commissions, recovery; also on Neon (run 50764030012) | tests/test_providers.js, test_booking_snapptrip_live.js (simulator) |
| Snapp Trip flights against the real sandbox | ❌ needs a Snapp Trip sandbox agency account (book/issue/cancel) | docs/PROVIDER-REQUIREMENTS.md |
| Snapp Trip hotels | ❌ waiting for the official hotel Swagger + sandbox host; assisted hotels meanwhile | server/providers/hotel-port.js |
| Customer flight booking screens | ✅ search to cancel, AR/FA/EN, phone + desktop (simulator) | test_platform_e2e_browser_live, screens |
| Central admin control (users/permissions, bookings, wallets, currencies, commissions, hotels, VPN, reports) | ✅ owner sees and uses every card; commission editable by the owner (audited) | test_platform_e2e_browser_live |
| Live flights / hotels in production | ❌ by design | Snapp Trip contract + production credentials + owner approval |
| Real payments / VPN sales | ❌ by design | no licensed provider; VPN stays sandbox (mock provider, labelled as a test) |
| Database before 2026-12-27 | ✅ no production change needed: live site does not use the DB; Render == Neon (counts + money total 160 000, re-checked 10:16Z) | docs/NEON-MIGRATION-PLAN.md |

## Why still NO-GO
1. Staging has not run with the owner's secrets yet; the role check must pass on the real Render runtime.
2. Snapp Trip is not contracted yet (no sandbox agency account, no production credentials); no payment or VPN provider: a commercial launch would sell nothing real.
3. The production database switch (Render -> Neon) needs the owner's approval and a fresh backup first.

## Rollback
Staging is a separate service: deleting or suspending it changes nothing in production. The live service `miri-iran-v6` was not modified.
