# Stage 3B fix - root cause analysis

Date: 2026-11-30. Input: the local test report of miri-iran-v6-wallet-stage3b-complete.zip (Windows, PostgreSQL 19.0, installed Chrome).
**Important limit:** the environment where this fix was written has NO PostgreSQL server. Everything below was derived by reading the code and
checked with MOCKED tests only. The real-database proof must come from `npm run test:live` and `npm run test:wallet-live` on your computer.

## Failure 1 + 2 - "account is active and verified" / "Please verify your e-mail first"  (CONFIRMED by code analysis: test defect)

* `repo.listOutbox()` returns mails `ORDER BY id DESC` (newest first).
* `tests/live/test_accounts_live.js` registered EMAIL, then ran an 8-way registration race for a second address (E2), then called
  `mail('verify')`, which returned the newest mail with template "verify" **regardless of recipient** = the verification mail of E2.
* The test therefore verified E2. "10 parallel uses: exactly one succeeds" was true (for E2), and EMAIL was never verified:
  `account is active and verified` failed, and `svc.login(EMAIL)` threw `Please verify your e-mail first.` (service.js:93) - exactly as reported.
* The 10-way verification itself, the transaction and the commit were NOT at fault. No change to server/customers/* was needed.
* Fix: the token is chosen by template AND recipient (`tests/helpers/outbox.js`, used by the live test). Nothing was removed.
* Side effect you should know: the live accounts run stopped at check 14 of 33 because of the crash, so **19 checks (login, sessions, profile,
  password change, reset, admin, audit) have never run against a real PostgreSQL**. They may pass or may reveal new problems. Treat the next run as the first real one.

## Failure 3 - "a customer that owns a wallet cannot be deleted (RESTRICT)"  (NOT confirmed: the exact cause needs your database)

What the code shows: `wallets.customer_id REFERENCES customers(id) ON DELETE RESTRICT` exists in migration 0003, no trigger or other FK cancels it,
and `customer_sessions` / `auth_tokens` are `ON DELETE CASCADE` (they never block). So the DELETE should be refused.
The old test required the SQLSTATE to be exactly `23503`, and printed nothing about what it actually got, so the report cannot tell whether
(a) PostgreSQL 19 answered with another integrity code such as `23001` (restrict_violation), or (b) the DELETE really succeeded.
I could not decide between (a) and (b) without a database, and I will not claim either.
* The check now reports the real SQLSTATE/message, accepts `23503` or `23001` (both mean "the database refused it because of the foreign key"),
  requires the error to name the wallets constraint, and additionally proves that the customer row and the wallet row still exist afterwards.
  A DELETE that succeeds still fails the test.
* `npm run db:diagnose-restrict` (tools/diagnose-restrict.js) prints exactly what your PostgreSQL answers. If it says "the DELETE SUCCEEDED",
  that is a real financial-integrity defect: stop and send me the output.

## Warning - node-postgres "client.query() when the client is already executing a query"  (CONFIRMED real defect, fixed)

`server/db/pool.js` ran `SET search_path` and `SET statement_timeout` inside `pool.on('connect')` without waiting. The caller's first query was then
sent on the same client while those two were still running. Fix: the setup is awaited (`prepare()`) before a connection is handed out, for
`query()`, `tx()` and `connect()` (migration runner). Same statements, same order, same transaction behaviour (BEGIN/COMMIT/ROLLBACK, retry on
40001/40P01); connections that fail setup or break at the socket level are discarded instead of reused. The regression test fails on the old
pool.js (80 overlapping queries) and passes on the new one. The live tests now also fail if any DeprecationWarning is raised.

## Optional local Chrome

`tools/playwright-local-chrome.js` is preloaded with `node -r` only when `MIRI_LOCAL_CHROME=1` (or `msedge`) or `CHROME_PATH` is set. No test file is edited.
