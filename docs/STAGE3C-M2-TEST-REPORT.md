# Stage 3C milestone 2 - test report (author's environment: Linux, Node, NO PostgreSQL, NO browser)

## Executed and passed (MOCKED: no PostgreSQL, no network)
| Suite | Result |
|---|---|
| tests/test_booking_m2.js (booking service on the in-memory PostgreSQL emulation shared with the wallet tests; HTTP layer) | 93 passed |
| tests/test_booking_domain.js (M1 domain + corrected refund math) | 44 passed |
| existing: accounts 91, wallet ledger 131, wallet http 113, migrations 55, ui-core 129, i18n 2939, preservation 151, fix-regression 21, local-chrome 14, polish 19 | all passed |
Hand-made mutation checks: removing the hold extension, the release on failure, or the booking row lock makes M2 tests fail.
Covered: success, failure, insufficient balance, atomic rollback after reserve, 10-way concurrent bookings (3 of 10), duplicate key x10, unknown reserve / ticket / cancel, late success, crash after provider answer, recovery (run twice), full / partial / concurrent refunds, refund-once per passenger, price increase confirmation, policy confirmation, passport validity, PII encryption, ownership (404), rate limit, frozen wallet, hold expiry, config safety.

## NOT RUN (nothing claimed)
* **tests/live/test_booking_m2_live.js - REAL PostgreSQL - NOT RUN** (about 35 checks, includes migration 0006, encryption in the real row, concurrency, rollback tool).
* tests/live/test_booking_live.js (M1), test_accounts_live.js, test_wallet_live.js: NOT RUN here; they must pass on your computer (acceptance: M1 first, then 86 existing live checks).
* Browser suites (43 / 25 / 17 / 7): NOT RUN here. This milestone changed no front-end file.
* Windows: NOT RUN on Windows (commands use `npm.cmd` and node only).
Caveat: the mocked tests prove logic and interleavings on an emulation; real locks, constraints, triggers and SQL syntax are proven only by the live suites above.
