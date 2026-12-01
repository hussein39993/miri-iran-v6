# Stage 3B Part 2 — handoff (for the next stage / reviewer)

## Architecture in one page
- **Customer UI** `js/wallet-me.js` (DOM, `WalletMe.mount(root)`) on top of `js/wallet-me-core.js` (pure logic, also served to the admin page). Translations: `js/i18n8.js` (keys `w3_*`, generated shape `[ar, fa, en]` so languages cannot drift).
- **Navigation:** the existing "Digital wallet" entry (`#/s/wallet`) now shows two separate areas (`js/views.js`): *My wallet (toman)* (new, real API, sandbox) and *Exchange rates & conversion* (Stage 2 preview, `js/wallet.js`, unchanged). If `wallet-me.js` fails to load the page behaves exactly as before.
- **Admin UI** `server/wallet/ui/admin-wallets.js` (one card inside `/admin`, own AR/FA/EN dictionary) served through two new allowlist entries in `server/wallet/handler.js`.
- **Error boundary:** `UI.showCrash` (js/ui.js) used by `route()` (js/app.js) and by the wallet switch (js/views.js).

## Rules the code keeps (and tests enforce)
1. Balances are only copied from server answers; after every money POST the screen re-reads `GET /api/wallet/me`.
2. Amounts are JSON integers of toman (`amountToman`), parsed by `MIWM.parseAmount` (digits normalised, decimals refused, never guessed).
3. One idempotency key per intention, sent in the JSON body (the shared API client cannot add headers). Same key + same body on every retry; unknown outcome → form locked until "retry same request" or a deliberate new request.
4. Only translated texts chosen by `error.code` are shown; server messages are never displayed. Text is inserted with `textContent`.
5. Admin: every money operation = mandatory reason + confirmation dialog; sandbox only.

## Test commands
`npm run test:all` (writes docs/test-logs/*), or individually: `test:wallet-ui-core`, `test:wallet-i18n`, `test:preservation`, `test:wallet-ui`, `test:wallet-admin-ui`, `test:legacy-ui`. Browser suites need `npm i --no-save playwright` and `npx playwright install chromium`; `NODE_PATH` may be needed if playwright is installed elsewhere.
The browser harness (`tests/helpers/app_harness.js`) runs the REAL router, ledger service and admin login with an in-memory DB emulation, serves the front end as GitHub Pages, forwards `https://miri-iran-v6.onrender.com/**` to the local backend and can inject faults (response dropped AFTER the server processed the request, 503, WALLET_BUSY, 429, delays).

## Suggestions for Stage 3C (not done)
Intent listing endpoint for admins; server-side history filters; return account status in `GET /api/wallet/me`; expose the admin cap in the health payload; translate the remaining Arabic-only admin sections; real-device and WebKit/Firefox tests.
