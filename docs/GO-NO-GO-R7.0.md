# Go / No-Go — R7.0 (2026-12-21)

**Internal development: COMPLETE for this scope (all with test evidence). Commercial launch: NO-GO (external blockers only).**
**Production rollout of R7.0: waiting for the owner's scope decision (docs/RELEASE-R7.0-PLAN.md). Production unchanged (R6.9 owner-only).**

| Area | Status | Evidence |
|---|---|---|
| Unit/integration (`test:all`) | ✅ 28/28 suites, 0 skipped (incl. owner-release guard + HTTP, payment gateway, providers, candidate guard, preservation 157) | docs/test-logs/r7.0/test-all.log |
| PostgreSQL 18 live suites | ✅ 16/16 (accounts 34, wallet 52, booking 36, booking M2 38, unified, staff, staff browser, VPN, VPN browser, operator, hotels, hotels browser, Snapp Trip, platform E2E browser, R7.0 services, R7.0 browser) | docs/test-logs/r7.0/pg18-*.log |
| Neon copy of production | ✅ run 50886206021: 0012 + 0013 applied, existing data unchanged, test:all + owner-release + 16 live suites | neon-integration-run-50886206021.log |
| Staging database | ✅ run 50886207154: 1-13 on both staging schemas | neon-staging-run-50886207154.log |
| Accounts + unified login + roles + MFA + recovery + enable/disable | ✅ (R6.x) | test_accounts_live, test_unified_postgres, test_staff_* |
| Admin write actions: staff/permissions, customers status, bookings resolve + **cancel for customer** + **ticket print**, wallets (owner), rates, **commissions**, hotels, **telecom catalogue + refunds**, **taxi requests**, VPN prices/refunds, reports incl. **profit**, audit, notifications | ✅ | test_r70_services_live, test_r70_browser_live, test_platform_e2e_browser_live |
| Flights: one-way/return, search, **filters/sort**, cabins, passengers + passport validation, pricing + commission, book/issue/cancel/refund, **e-ticket PDF ar/fa/en with/without price**, wallet + transactions | ✅ (Snapp Trip simulator) | test_booking_snapptrip_live, test_r70_* |
| Hotels: catalogue, **filters city/stars/name + map link**, assisted requests | ✅ assisted; Snapp Trip hotel API ❌ external | test_hotels_*, test_r70_browser_live |
| Telecom top-up + internet packages (IR + IQ) | ✅ sandbox (mock supplier), wallet hold/capture/release/refund, recovery | test_r70_services_live |
| Taxi with map + requests | ✅ assisted requests (API-tested; map needs external tiles) ; Snapp Taxi ❌ external | test_r70_services_live |
| VPN catalogue + prices + orders | ✅ sandbox; real sales ❌ (provider) | test_vpn_* |
| Wallet: IRT ledger, IQD/IRT rates, owner manual deposit, no double charge, no negative balance, ledger reconciliation | ✅ | test_wallet_live, integrity checks in Neon runs |
| Payment gateway interface | ✅ port + sandbox gateway (signed callbacks); real gateway ❌ external | tests/test_payment_gateway.js |
| UI: ar/fa/en, RTL/LTR, phone + desktop, demo wizards hidden where the real service exists | ✅ for the R6.6-R7.0 screens; older static pages keep their existing design | screens in docs/test-logs/r6.6..r7.0 |
| Owner-only production guard keeps every new commercial route closed | ✅ | test_r70_services_live, test_owner_release_* |

## Remaining = external only
See docs/EXTERNAL-BLOCKERS.md (Snapp Trip flight sandbox/production, Snapp Trip hotels, Snapp Taxi, payment gateway, telecom supplier,
VPN provider, real e-mail sending, map licence, owner's production scope decision).

## Known limits (honest)
- Taxi browser flow was not run in automated tests (the map loads external OpenStreetMap/OSRM services that the test environment blocks); the
  request API behind it is fully tested.
- Partial cancellation of a Snapp Trip booking is refused until Snapp Trip documents the ticket-to-passenger mapping.
- Older pre-R6 demo pages (train, bus, visa, etc.) remain informational; they do not take payments or bookings.
