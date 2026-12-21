# Go / No-Go — R6.6 (2026-12-21)

**Decision: NO-GO for commercial deployment and for merging PR #2 today.**
**GO for:** the free Render staging service (created, sandbox only) and owner acceptance testing on it.
Replaces docs/GO-NO-GO-R6.3.md (kept for history).

## Gates
| Gate | Status | Evidence |
|---|---|---|
| Automated tests | ✅ test:all 23/23, 0 skipped | docs/test-logs/r6.6/test-all.log |
| Live PostgreSQL 18 suites (12) | ✅ all pass, incl. new hotels + hotels browser | docs/test-logs/r6.6/pg18-*.log |
| Neon integration (copy of real data, test branch) | ✅ run 50758778018: 0009 + 12 live suites, existing data unchanged | docs/test-logs/r6.6/neon-ci-run-50758778018.log |
| Real database backup | ✅ resolved: run 50697001212, encrypted artifact kept until 2027-03-21 | docs/DB-BACKUP-AR.md |
| Database continuity (Render DB expires 2026-12-27) | ✅ resolved: Neon project restored (run 50700265069); live site does not use the DB | docs/NEON-MIGRATION-PLAN.md |
| Staging database | ✅ Neon branch `staging`, schema `sandbox_staging` (empty) migrated 1-9; data copy unchanged | run 50758778032 |
| Owner MFA tooling + Windows provisioning | ✅ resolved: `npm.cmd run admin:provision` works on Windows, generates MFA key + SESSION_PEPPER | tests/test_admin_provision.js |
| Render staging service | ⏳ created (`miri-iran-staging`, free, auto-deploy off); waits for the owner's secrets | docs/RENDER-STAGING.md |
| Role sign-in on staging (Super Admin, Admin, Employee, Agent, Customer) | ⏳ after secrets; already passing locally + on Neon test branch | test_staff_live, test_staff_browser_live, test_unified_postgres |
| Hotels / notifications / reports | ✅ assisted hotel requests (no payment), notifications for hotel/VPN/booking, reports | test_hotels_live, test_hotels_browser_live |
| Mobile + desktop, AR/FA/EN | ✅ for the new screens (390px phone, rtl/ltr, no overflow) | docs/test-logs/r6.6/screens |
| Live flights (Charter724 / Snapp Trip) | ❌ by design | no official production docs, credentials or contract (docs/PROVIDER-REQUIREMENTS.md) |
| Real payments / VPN sales | ❌ by design | no licensed provider; VPN stays sandbox (mock provider, labelled as a test) |
| Production cutover to Neon | ⏳ plan ready, needs owner approval + fresh backup | docs/NEON-MIGRATION-PLAN.md "Final cutover plan" |

## Why still NO-GO
1. Staging has not run with the owner's secrets yet; role sign-in must pass on the real Render runtime.
2. No contracted provider for flights, hotels, payments or VPN: a commercial launch would sell nothing real.
3. The production database switch (Render -> Neon) needs the owner's approval and a fresh backup first.

## Rollback
Staging is a separate service: deleting or suspending it changes nothing in production. The live service `miri-iran-v6` was not modified.
