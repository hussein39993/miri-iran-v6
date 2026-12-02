# Stage 3B Part 2 — Test report (actual results)

All numbers below were produced by `node tools/run-all-tests.js` in this delivery; the raw output of every suite is in `docs/test-logs/` (start with `SUMMARY.txt`). Nothing was edited by hand.

**Environment:** Node v22.23.5, Linux sandbox, Chromium 157.0.8103.78 via Playwright. **No PostgreSQL server was available**: every backend test uses the in-memory database emulation (`tests/helpers/fake_ledger.js`); **no SQL was executed**. Live database testing is an **unresolved deployment blocker** (docs/STAGE3B-PART2-KNOWN-ISSUES.md).

## Results

| # | Suite | Result | Notes |
|---|---|---|---|
| 01 | `tests/test_accounts.js` (Part 3A/1) | 91 passed | mocked, SQL not executed |
| 02 | `tests/test_airport_combobox.js` (Part 0) | 43 passed | Chromium, mock API |
| 03 | `tests/test_wallet_ledger.js` (Part 1) | 131 passed | mocked ledger |
| 04 | `tests/test_wallet_http.js` (Part 1) | 113 passed | after the admin allowlist change |
| 05 | `tests/test_wallet_migrations.js` (Part 1) | 55 passed | rollback / migration text checks, no PostgreSQL |
| | **Baseline reproduced** | **433 passed** | = 91 + 43 + 131 + 113 + 55. Your independent figure of 390 omits the 43 airport tests; the other four suites match exactly (91 + 131 + 113 + 55). |
| 06 | `tests/test_wallet_ui_core.js` | 129 passed | amount parsing, keys, retry rules, pending memory, filters, static safety scans |
| 07 | `tests/test_wallet_i18n.js` | 2,939 checks passed | key sets, placeholders, scripts, all error codes, dead keys |
| 08 | `tests/test_preservation.js` | 141 checks passed | 123 Part 1 files compared; 11 documented modifications; migrations 0001-0004 identical |
| 09 | `tests/test_wallet_ui_browser.js` | 25 tests, 280 assertions passed | customer wallet in Chromium |
| 10 | `tests/test_wallet_admin_browser.js` | 17 tests, 116 assertions passed | admin wallet screens in Chromium |
| 11 | `tests/test_legacy_regression.js` | 7 tests, 34 assertions passed | preserved services (smoke level) |

Suites 06-11 are new in Part 2. Counts of "checks" and "assertions" are not comparable with "tests"; they are listed as each suite reports them.

## What the browser tests prove (all executed)
Customer wallet (09):
- loads through GitHub-Pages -> Render emulation (CORS + CSP + bearer token): 4 balances, sandbox banner, toman, no page errors
- not signed in: friendly gate with a link to sign in, no request to the wallet API
- invalid / expired session token: 401 SESSION_INVALID shows the sign-in gate (not a blank page)
- sandbox deposit: Persian digits, confirmation dialog (cancel sends nothing), success receipt, balance from the SERVER
- amount validation in the browser: nothing is sent for empty, zero, decimal, text, negative, over the limit
- IDEMPOTENCY: server processes the deposit but the response is lost -> automatic retry with the SAME key -> money moves ONCE
- IDEMPOTENCY: WALLET_BUSY and 503 then success -> retried, one ledger row, same key
- IDEMPOTENCY: answer unknown after all retries -> form LOCKED on the same request; "retry same request" -> original receipt, still ONE ledger row
- IDEMPOTENCY: page reloaded while the request is open -> the key survives in the tab; retry creates NO second deposit
- IDEMPOTENCY: a double click creates one dialog and ONE request
- 429 RATE_LIMITED: message, submit disabled for a countdown, nothing written, same key allowed afterwards
- daily sandbox limit (server rule): clear message with the amount left, nothing written
- restricted account: ACCOUNT_RESTRICTED shown in the chosen language, no money moves
- frozen wallet: status chip + note, deposit form disabled; reading still works
- deposit intent: pending balance grows (server), receipt shows the intent id; admin resolves -> available
- history: pages of 25 with "load more", filters (type, direction, dates), details view, XSS-safe text
- reservations tab: active reservations from the server with remaining / captured / expiry
- payment methods: sandbox available; Iranian cards, Toman Cash and manual transfer clearly NOT available; no card/bank input anywhere
- exchange-rate feature is preserved and SEPARATE from the wallet balance; other services still open
- white screen protection: failing / missing / broken scripts never blank the page (normal and storage-blocked)
- private / incognito-like browsing: storage blocked, no crypto.randomUUID, no crypto at all -> still works; money still moves once
- cold start (Render waking up): slow answer shows the waking message, then the wallet; network failure shows retry
- languages, RTL/LTR, themes, mobile and desktop: direction, translated texts, no horizontal scroll, readable contrast change
- language switch while on the wallet re-renders in the new language and keeps working; keyboard: tabs by arrows, dialog focus trap
- security: wrong-origin page cannot read the wallet (CORS), token never goes to another host, no secrets in storage

Admin wallet (10):
- static files: wallets.js and wallet-core.js are served with the strict CSP; the core is the same file the customer site uses; no path traversal
- login -> existing admin sections intact (rates, customers) + new wallet card; no "null" text; no CSP violations; no JS errors
- search + open: finds by customer number, shows 4 balances, status chip, reservations and ledger
- MANDATORY REASON: empty or 2-character reason is refused in the browser, nothing is sent, field error shown
- deposit: confirmation dialog lists wallet, amount and reason; cancel sends nothing; confirm moves money once; ledger shows reason, actor and key
- IDEMPOTENCY (admin): response lost after the server processed -> automatic retry, SAME key, ONE ledger row; exhausted -> locked, retry-same -> still one row
- debit: reference required, danger dialog focuses CANCEL by default, INSUFFICIENT_FUNDS translated; then a valid debit
- reserve -> partial capture -> release the rest -> refund the capture (reservation buttons and ledger buttons prefill the forms)
- pending deposit: confirm and cancel from ledger rows; intent create + resolve with the id shown in the result
- wallet status: freeze (customer is blocked), unfreeze, close with money (refused: WALLET_NOT_EMPTY, with danger dialog)
- integrity: one wallet and all wallets report OK; a tampered balance is detected and listed
- expired reservations job: confirmation then result counts
- read-only server (WALLET_ADMIN_MONEY_OPS=false): banner, submit disabled; FINANCE_NOT_AUTHORIZED message for an admin not on the finance list
- admin not on WALLET_FINANCE_ADMINS gets a translated refusal and nothing is written
- languages: Arabic / Persian / English switch changes direction, labels, dialogs and errors; reason + confirm stay mandatory
- mobile + dark theme: wallet card usable at 390 px, tables scroll inside their container, no horizontal page scroll
- XSS: a reason with HTML / script text is shown as plain text in the ledger and in the dialog

Legacy regression (11):
- navigation, brand, language (ar / fa / en direction) and theme toggle keep working
- flights: form with the two airport comboboxes, passengers, cabin and the search button is present and interactive
- hotels: demo search works and shows results
- taxi page: search box, quick destinations and location button present; a quick destination reacts
- mobile recharge: phone + operator + amount wizard still advances
- exchange rates page and the wallet "Exchange rates" tab (Stage 2 preview) still render with rates and tabs
- profile / account screen and offers / bookings pages render

## How the browser tests are built (and their limits)
- Front end = the real repository files, served as `https://hussein39993.github.io/miri-iran-v6/`; the real `index.html` CSP applies.
- Backend = the real router, ledger service, admin login / CSRF code. Requests to `https://miri-iran-v6.onrender.com/**` are forwarded to it with the real `Origin` header (CORS preflight included).
- Faults injected in the forwarding layer: response dropped **after** the server processed the request, request dropped before, 503, WALLET_BUSY, 429, slow answers.
- Limits: in-memory database (no SQL), Chromium only, emulated hosting, no real Render cold start, no real device.

## Bugs found by these tests and fixed before delivery
1. Forms stayed disabled after a definite refusal (customer and admin screens).
2. Admin confirmation dialog printed "[object HTMLElement]" instead of its rows.
3. The customer screen claimed "real payments: off" from a health field the server does not send; it now shows the real `environment` / `paymentProvider`.

## Not run
`tests/live/test_wallet_live.js`, `tests/live/test_accounts_live.js` (need PostgreSQL); the original legacy suites (`tests/test.js`, `test_v5.js`, `test_server.js`, `test_charter724.js`, `test_wallet.js`) which are not in the uploaded ZIP; Firefox / WebKit / real devices.

## Reproduce
```
npm install
npm install --no-save playwright
npx playwright install chromium
npm run test:all
```

## Runner summary (verbatim)
```
Miri Iran V6 - Stage 3B Part 2 - test run
Started: 2026-11-30T03:22:19.970Z
Node v22.23.5 on linux 6.18.44-fc-v880

PASSED   01-accounts                    exit 0  2.1 s  | ALL 91 MOCKED ACCOUNT TESTS PASSED (SQL not executed: see tests/live)
PASSED   02-airport-combobox            exit 0  11.3 s  | 43 passed, 0 failed (Chromium 157.0.8103.78, local mock API)
PASSED   03-wallet-ledger               exit 0  0.2 s  | ALL 131 MOCKED WALLET LEDGER TESTS PASSED (SQL not executed: see tests/live)
PASSED   04-wallet-http                 exit 0  1.4 s  | ALL 113 WALLET HTTP / AUTHORIZATION TESTS PASSED (SQL not executed: see tests/live)
PASSED   05-wallet-migrations           exit 0  0.0 s  | ALL 55 MIGRATION / ROLLBACK TESTS PASSED (SQL not executed on PostgreSQL: see tests/live)
PASSED   06-wallet-ui-core-static       exit 0  0.1 s  | ALL 129 WALLET UI CORE + STATIC SAFETY TESTS PASSED
PASSED   07-wallet-i18n                 exit 0  0.0 s  | ALL 2939 TRANSLATION CHECKS PASSED
PASSED   08-preservation                exit 0  0.0 s  | ALL 141 PRESERVATION CHECKS PASSED (123 Part 1 files compared; 11 documented modifications)
PASSED   09-wallet-ui-browser           exit 0  41.1 s  | 25 tests passed, 0 failed; 280 assertions (Chromium 157.0.8103.78, real backend code + in-memory DB emulation, SQL not executed)
PASSED   10-wallet-admin-browser        exit 0  19.3 s  | 17 tests passed, 0 failed; 116 assertions (Chromium 157.0.8103.78, real backend code + in-memory DB emulation, SQL not executed)
PASSED   11-legacy-regression-browser   exit 0  5.9 s  | [recharge] catalog failed: IranSupplierAdapter NOT_INTEGRATED

ALL SUITES PASSED
Finished: 2026-11-30T03:23:41.527Z
NOT RUN: tests/live/* (needs a real PostgreSQL); legacy suites tests/test*.js of the Part 0 repo (missing from the uploaded ZIP).
```
