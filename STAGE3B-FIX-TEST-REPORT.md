# Stage 3B fix - test report (2026-11-30)

## Executed in the environment that produced this fix (Linux, Node 22, NO PostgreSQL, NO browser)
| Suite | Type | Result |
|---|---|---|
| test_accounts | mocked DB | 91 passed |
| test_wallet_ledger / http / migrations | mocked DB | 131 / 113 / 55 passed |
| test_wallet_ui_core (static) | no DB | 129 passed |
| test_wallet_i18n | no DB | 2939 passed |
| test_preservation | file hashes | 149 passed (141 before + 8 new pins/guards); 14 documented modifications (11 + the 3 fixed files) |
| test_fix_stage3b (NEW) | mocked pg driver | 21 passed; proven to FAIL on the old pool.js (80 overlapping queries) |
| test_local_chrome_config (NEW) | mocked | 8 passed |

Raw output: docs/test-logs/*.log and SUMMARY.txt (written by tools/run-all-tests.js with SKIP_BROWSER=1).
The browser logs 09-11 in that folder are from the earlier delivery, not from this run.

## NOT executed here - nothing is claimed
* tests/live/test_accounts_live.js and tests/live/test_wallet_live.js (real PostgreSQL): **NOT RUN**. They are corrected but unverified. Status: PENDING your local run.
* Browser suites (airport 43, customer wallet 25, admin wallet 17, legacy 7): **NOT RUN** (no Chromium/Chrome here). Front-end files were not modified, so they are expected to be unaffected; this is an expectation, not a result.

## Acceptance (your conditions)
All previously passing checks still pass (offline ones re-run above) | real accounts test: PENDING | real wallet test: PENDING | independent local retest: PENDING.
Stage 3B is NOT approved by this report. Do not start Stage 3C or production.
