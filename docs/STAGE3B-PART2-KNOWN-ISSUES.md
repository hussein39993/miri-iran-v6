# Known issues and unresolved dependencies — Stage 3B Part 2

## DEPLOYMENT BLOCKERS (must be resolved by the owner before any production deployment)
1. **Live PostgreSQL testing was NOT done.** No PostgreSQL server was available in the build environment. Every backend test in this ZIP (Part 1 and Part 2) ran against an in-memory emulation of the database (`tests/helpers/fake_ledger.js`); **no SQL statement was executed**. The live suites `tests/live/test_wallet_live.js` (50 checks) and `tests/live/test_accounts_live.js` exist but were **not run**. Required before deployment: run `npm run db:migrate`, `npm run test:wallet-live` and `npm run test:live` against a scratch PostgreSQL database (see docs/STAGE3B-PART2-DEPLOY-AR.md).
2. **The legacy regression suites are missing.** `npm test` refers to `tests/test.js`, `test_v5.js`, `test_server.js`, `test_charter724.js` and `test_wallet.js`, which are not in the uploaded Part 1 ZIP. Part 2 added `tests/test_legacy_regression.js` (browser smoke checks of flights, hotels, taxi, recharge, rates, accounts, navigation) and `tests/test_preservation.js` (byte-for-byte comparison with the Part 1 files). They are **not a replacement** for the original suites; restore those files from the repository and run `npm test`.

## Not verified in this environment
- Real deployment: GitHub Pages and Render were emulated (page served as `https://hussein39993.github.io/miri-iran-v6/`, requests to `https://miri-iran-v6.onrender.com` forwarded to the local backend code with the real Origin header, so CORS, the page CSP and bearer tokens were exercised). A real Render cold start, real network latency and real CORS configuration on Render were **not** tested.
- Browsers: **Chromium only** (version in the logs). Safari / iOS (WebKit) and Firefox were not tested. An earlier real-iPhone test of the airport combobox (Part 0) is unrelated to the wallet screens.
- Accessibility: keyboard use (tabs, dialog focus trap, Escape) is tested; no screen-reader audit was done.
- Real e-mail, Toman Cash, Shetab cards, manual bank transfer: **not integrated by design**; shown as not available.

## Limitations of the implementation (honest list)
1. **History filters apply to loaded rows only.** The Part 1 API pages by `before` and has no filter parameters; changing that would change the API contract, which was forbidden without justification. The screen says so and offers "Load more".
2. **Admin cannot list payment intents.** There is no endpoint for it. The intent id is shown in the customer's receipt and in the admin result when an intent is created; resolving a customer's intent needs that id (admin form "Resolve payment intent"). Confirming the raw `deposit_pending` ledger row of an intent-backed deposit moves the money but leaves the intent record `pending` (the backend settles intents only through "resolve"). Use "Resolve payment intent" for intent-backed deposits.
3. **Admin per-operation cap is not exposed by the API.** The screen shows the documented default (50,000,000 toman) and learns the real cap from a `LIMIT_EXCEEDED` answer; the server always enforces it.
4. **The customer's account restriction is only discovered on the first refused action** (`ACCOUNT_RESTRICTED` message); the wallet API does not return the account status to customers.
5. **The pending-request memory lives in `sessionStorage` of the tab.** If the user closes the tab while a request has an unknown result and later submits again, a new key is used; the history and the message "check your balance and history" are the only protection in that case. In private mode with storage blocked the memory is kept in RAM only (lost on reload).
6. **Retry timing:** automatic retries wait 0.8 / 1.6 / 3.2 s (4 attempts). On a very slow Render cold start the result may end as "unknown"; the form then stays locked and retrying is safe by design (same key).
7. **Admin page: only the new wallet card is trilingual.** The Part 3A / Stage 2 sections of the same page (rate management, customers, sandbox mailbox) remain Arabic-only as before.
8. **Stale duplicate files in the repository root** (`app.js`, `core.js`, `views.js`, `wizard.js`, `i18n*.js`, …) are copies from earlier stages and are not loaded by `index.html` (it loads `js/…`). They were not touched, so they differ from the updated `js/` files; do not copy from them.
9. **Test-only hooks** `window.MI_W3_RETRY_DELAYS` and `window.MI_AW_RETRY_DELAYS` shorten retry delays in tests. They are inert unless a page defines them.
10. In the test harness the accounts handler is a stub, so the admin "customers" and "mailbox" cards show "Unknown API route" there; this is a harness effect, not a product defect.
11. Money amounts in Arabic use Latin digits on purpose (the Arabic-Indic zero looks like a bullet); dates follow the language's locale.

## Bugs found by the new tests and fixed in this delivery
- Forms stayed disabled after a definite refusal (customer and admin) — fixed, regression assertion added (`daily sandbox limit` test).
- Admin confirmation dialog printed "[object HTMLElement]" instead of the rows — fixed.
- The customer "provider line" claimed "real payments: off" from a field the server does not send — replaced by the real `environment` and `paymentProvider` fields.

## Unresolved dependencies for later stages
Licensed payment partner (Toman Cash or a Shetab gateway) and its credentials; real e-mail provider (Resend/Brevo); upgrade or migration of the free Render PostgreSQL (expires 2026-12-27, per project notes); Stage 3C (deposits + admin dashboard) and 3D (roles, 2FA, security, performance) as planned.
