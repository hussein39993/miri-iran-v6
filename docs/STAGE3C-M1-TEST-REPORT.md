# Stage 3C milestone 1 - test report (author's environment: Linux, Node, NO PostgreSQL, NO browser)

## Executed (MOCKED - no PostgreSQL, no network)
| Suite | Result |
|---|---|
| tests/test_booking_domain.js (state machine, money rules, mock provider, submit, crash recovery, inbox) | 44 passed |
| tests/test_local_chrome_config.js (incl. new argv-based preload + Playwright lookup) | 14 passed |
| tests/test_fix_stage3b.js | 21 passed |
| tests/test_stage3b_polish.js | 19 passed |
| tests/test_preservation.js | see SUMMARY.txt (run after the final build) |
| existing mocked suites (accounts 91, ledger 131, http 113, migrations 55, ui-core 129, i18n 2939) | see SUMMARY.txt |
Mutation checks done by hand: breaking the transition guard or the rounding direction makes the new tests fail.

## NOT RUN (you must run these; nothing is claimed)
* **tests/live/test_booking_live.js - REAL PostgreSQL - NOT RUN** (about 45 checks: constraints, status guard, append-only events, hold extension, 30-day unknown hold untouched by the expiry job, 20-way parallel submit, 10-way and raw concurrent refund cap, idempotent refunds, inbox, rollback, no deprecation warning).
* tests/live/test_accounts_live.js (34) and test_wallet_live.js (52): NOT RUN here (they passed on your computer for the previous package). They must be re-run: the runner and pool were not changed in this milestone but the acceptance rule is 86/86.
* Browser suites (airport 43, customer wallet 25, admin wallet 17, legacy 7): NOT RUN here.
* Windows: the new runner (argument-based preload) is NOT RUN on Windows; it is verified only by mocked tests and by reading.
