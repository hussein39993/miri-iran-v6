# Final acceptance checklist — Stage 3B Part 2

Legend: **[x]** verified by an executed test in this delivery (see docs/test-logs/); **[ ]** to be done by the owner; **[!]** blocked / not verifiable here.

## A. Delivery
- [x] ZIP integrity verified (`unzip -t`) before delivery; SHA-256 given in the delivery message.
- [x] CHANGELOG.md updated; Arabic install guide; deployment guide; added / modified file list; test report with raw logs; known issues.
- [x] No automatic deployment; nothing was pushed anywhere.

## B. Customer wallet (requirements 1-6, 10-14)
- [x] Available / reserved / pending / total balances in toman, copied from the server (static scan: no arithmetic on balances).
- [x] Transaction history: pages of 25, "load more", filters (type, direction, dates), details view.
- [x] Active reservations with remaining / captured / released / expiry.
- [x] Sandbox test deposit and deposit intent; confirmation dialog; loading, retry, unknown-result, success and error states.
- [x] Safe idempotency: same key on retries; response lost after processing → ONE ledger row; page reload mid-request → ONE ledger row; double click → ONE request; `IDEMPOTENCY_KEY_REUSED`, 429, 5xx handled.
- [x] Payment methods: Iranian bank cards, Toman Cash, manual transfer clearly "not connected / planned"; no inputs; no data sent.
- [x] Exchange-rate preview preserved in its own tab, with a separation note; real wallet numbers never appear in it.
- [x] Arabic, Persian, English: 222 customer keys + 204 admin keys, identical key sets, placeholders, scripts, every error code of the contract.
- [x] RTL / LTR, light / dark, mobile 360 px and desktop 1280 px: direction, no horizontal scroll, theme colours.
- [x] No white screen: route boundary, pane boundary, missing / throwing wallet script, missing translation file, blocked storage, no `crypto.randomUUID`, no `window.crypto`.
- [x] GitHub Pages + Render compatibility emulated (CORS, CSP, bearer token). [!] Real Render / GitHub Pages not tested.

## C. Administration (requirements 8-9)
- [x] Wallet / customer search, balances, status, reservations, admin ledger (actor, reason, key, provider), pagination.
- [x] Deposit, debit, reserve, release, capture, refund, pending deposit / confirm / cancel, intent create / resolve, freeze / unfreeze / close.
- [x] Mandatory reason (3-200) and confirmation dialog for every operation; danger dialogs focus "Cancel".
- [x] Integrity check (one wallet, all wallets, tamper detected); expired-reservation release; read-only banner; FINANCE_NOT_AUTHORIZED message.
- [x] CSP respected (no inline script / style, no violations logged); XSS text shown as plain text.

## D. Restrictions
- [x] Wallet backend not rebuilt; migrations 0001-0004 byte-identical; API contract and financial rules unchanged (preservation test, 141 checks).
- [x] Only one backend file changed (`server/wallet/handler.js`: two static-file allowlist entries), documented and justified in CHANGELOG.md.
- [x] No service or customer data removed; flights, hotels, taxis, recharge, accounts, exchange preview render (legacy browser regression).
- [x] Sandbox only; no real payment code, URLs or credentials (static scan).
- [!] **Live PostgreSQL tests not run — deployment blocker.**
- [!] **Original legacy test suites missing from the upload.**

## E. Owner actions before production
- [ ] Run the live PostgreSQL suites on a scratch database (docs/STAGE3B-PART2-DEPLOY-AR.md).
- [ ] Restore and run the original legacy suites (`npm test`).
- [ ] Upload the changed files to GitHub, check Render deploy, run the post-deployment checks.
- [ ] Test on a real iPhone and in Safari / Firefox.
- [ ] Review docs/STAGE3B-PART2-KNOWN-ISSUES.md and approve Stage 3C.
