# STAGE3B-HANDOFF — for the developer of Stage 3B Part 2 (frontend + admin interface)

Part 1 (this ZIP) is the **backend, database and financial-security layer**. It is complete, tested (see `docs/STAGE3B-TEST-REPORT.md`) and
**SANDBOX only**. Part 2 builds the customer wallet screens and the admin screens on top of it. Read `WALLET-API-CONTRACT.md` first: it is the contract.

## 0. Ground rules that still apply
* Keep `WALLET_ENV`, `DB_SCHEMA` and `MAIL_MODE` at `sandbox`. No real payments. Do not deploy automatically; the owner deploys.
* **Do not edit** `server/db/migrations/0001…0004` (they are applied / checksum-pinned; `tests/test_wallet_migrations.js` fails if they change). New tables = new file `0005_*.sql` (+ a matching `server/db/rollbacks/0005_*.down.sql`).
* Do not redesign the frontend; follow the existing look, the three languages (AR/FA/EN, RTL), the CSP (`default-src 'self'`, no inline scripts, no `innerHTML` with data) and the shared API client `js/api.js`.
* All money in the UI is **toman** (`IRT`), integers. Format only for display.

## 1. What exists now (do not rebuild it)

| Area | Where | State |
|---|---|---|
| Customer accounts, sessions, audit chain | `server/customers/*`, migrations 0001-0002 | Stage 3A, unchanged except the registration hook below |
| **Wallet ledger core** | `server/ledger/service.js` | All financial logic: deposit, debit, reserve, release, capture, refund, pending deposit/confirm/cancel, payment intents, freeze/close, reads, integrity, expiry job |
| SQL | `server/ledger/repo.js` | Every query, parameterised |
| HTTP | `server/ledger/handler.js` | Customer + admin routes (`WALLET-API-CONTRACT.md`) |
| Money rules / validation | `server/ledger/money.js` | Integer toman, IDs, references, idempotency key format |
| Config | `server/ledger/config.js` | All `WALLET_*` env vars (see `.env.example`) |
| Payment-provider seam | `server/ledger/providers/index.js` | Sandbox adapter + **disabled** `tomancash` placeholder |
| Tables | migrations `0003_wallet_core.sql`, `0004_wallet_payment_intents.sql` | `wallets`, `wallet_transactions` (append-only ledger), `wallet_reservations`, `wallet_idempotency_keys`, `wallet_payment_intents`, `wallet_provider_events` |
| Automatic wallet creation | `server/customers/service.js` (hook in `register`) + migration back-fill + lazy creation on first access | Every customer has exactly one wallet |
| Existing exchange-rate "wallet" | `server/wallet/*`, `js/wallet.js`, `js/wallet-core.js`, `server/wallet/ui/admin.*` | **Different feature** (public currency rates + the admin login). Untouched. Name clash to be aware of: `/api/wallet/rates` and `/api/admin/rates` belong to it; the new money routes are `/api/wallet/me*` and `/api/admin/wallet*`. |
| Tools | `tools/wallet-verify.js` (`npm run wallet:verify`), `tools/rollback-wallet-3b.js` | Integrity check / rollback |

Request routing (`server/app.js`): accounts → **ledger** → rates handler. The ledger handler only claims `/api/wallet/me*`, `/api/health/wallet`, `/api/admin/wallet`, `/api/admin/wallets*`.

## 2. Architecture in one picture
```
browser ── Bearer token ──► /api/wallet/me*        ─┐
admin page ── cookie+X-Miri-Admin ─► /api/admin/wallet* ─┤  ledger/handler.js  (auth, validation, rate limit, error hygiene)
internal code (booking flow, jobs) ──────────────────────┤  ledger/service.js  (rules; ONE DB transaction per operation)
                                                          └─ ledger/repo.js ─► PostgreSQL (CHECKs, unique indexes, append-only triggers)
```
One operation = one transaction: **claim idempotency key → lock wallet row (`FOR UPDATE`) → check rules → append immutable ledger row + update wallet → audit row → store answer → commit.**
Safety layers (any one of them stops a bad write): application checks · row lock · optimistic `version` check · unique `(wallet_id, seq)` · CHECK constraints (no negative balance, fixed shape per transaction kind, IRT/sandbox only) · deferred trigger “wallet balances must equal the newest ledger row” · append-only ledger triggers · unique business-reference indexes.

## 3. What Part 2 must build

### 3.1 Customer frontend (use `window.Api`, `js/account.js` as the pattern)
1. **Wallet page / panel** for a signed-in customer: balances (available, reserved, pending, total) from `GET /api/wallet/me`, always labelled **toman** and with a visible “test money / sandbox” notice (`notice`, `environment`).
2. **Transaction history** from `GET /api/wallet/me/transactions` with “load more” (`before=nextBefore`). Show kind (translated), signed effect, balance after, reference, date. `GET …/transactions/<id>` for a detail view.
3. **Active reservations** from `GET /api/wallet/me/reservations`.
4. **Add test money**: form → `POST /api/wallet/me/sandbox-deposit`; show the daily limit from `limits.sandboxSelfDeposit` and `remainingTodayToman` from `DAILY_LIMIT_EXCEEDED`. Optional second button “start a payment” → `POST /api/wallet/me/deposit-intents` and show the pending amount (an admin resolves it in sandbox).
5. **Translations (AR / FA / EN)** for every `error.code` in the contract §6, for each transaction `kind`, for status names. Add new keys in a new `js/i18n8.js` (do not edit older i18n files unless needed).
6. **Idempotency in the browser — important**: `js/api.js` cannot send custom headers, so put the key in the JSON body: `Api.post('/api/wallet/me/sandbox-deposit', { amountToman, idempotencyKey })`. Generate it with `crypto.randomUUID()` **when the form is opened**, keep it while the request is open or retried, create a new one after a success or after `IDEMPOTENCY_KEY_REUSED`. `Api.post` does **not** retry by default (`retries: 0` for POST): on `NETWORK`/`TIMEOUT`/`503`/`WALLET_BUSY`/`CONCURRENT_UPDATE` retry yourself **with the same key** (safe: money moves once). Disable the submit button while a request is running.
7. Handle `401 SESSION_INVALID` (api.js already clears the token and fires `mi-session-ended`).
8. Amounts: send integers only (`Number.parseInt` after stripping separators; convert Persian/Arabic digits first). Never send a string or a decimal.

### 3.2 Admin interface (`server/wallet/ui/admin.html|js|css`, same-origin, cookie session)
Extend the existing admin page (it already has login, CSRF header handling and the customers list). Add a **Wallets** section:
1. Search (`GET /api/admin/wallets?q=`), open one customer: balances, status, active reservations, ledger (admin view shows actor, idempotency key, provider).
2. Forms for deposit, debit, reserve, release, capture, refund, pending-deposit, pending-confirm/cancel, intent create/resolve, freeze/unfreeze/close — each with a **mandatory reason**, a fresh Idempotency-Key per form open, a confirmation step for debit/refund/close, and the admin cap shown (`WALLET_ADMIN_MAX_AMOUNT_TOMAN`).
3. **Integrity** button (`/api/admin/wallet/integrity`) and “release expired reservations”.
4. Every `POST` needs header `X-Miri-Admin: 1` (look at how `admin.js` already does it). Admin has **no CORS**: serve the page from the backend (as today).
5. Show `FINANCE_NOT_AUTHORIZED` / `ADMIN_MONEY_OPS_DISABLED` as clear messages (read-only mode).
6. Suggested (not built): audit-log viewer filtered by `wallet_*` actions (`audit_logs` table; `verifyChain` in `server/customers/audit.js`).

### 3.3 Tests Part 2 should add
Browser tests for the new screens (pattern: `tests/test_airport_combobox.js`, Chromium + mock API), i18n key completeness for AR/FA/EN, and an HTTP test per new admin form if the backend is touched. Keep `npm run test:available` green.

## 4. Decisions Part 2 must know (and may question)
* **Customers can add sandbox money to themselves** (`sandbox-deposit`, capped 1,000,000 per request / 5,000,000 per 24 h). It exists so the UI can be developed and demoed. Switch off with `WALLET_SANDBOX_SELF_DEPOSIT=false`. It must never exist in production.
* **Admin is one account** (`WALLET_ADMIN_USER`), reusing the rates-admin cookie. `WALLET_FINANCE_ADMINS` / `WALLET_ADMIN_MONEY_OPS` are the guard rails; real roles (viewer/finance/super) are future work.
* **Single-entry ledger.** Each row records the signed effect on the customer's three buckets plus balances after. There is no company-side account (no double entry yet); `verifyWallet/verifyAll` prove each wallet equals its own ledger. Double entry / settlement accounts belong with the real gateway (Stage 3C).
* **No transfers between wallets** (so no multi-wallet deadlock ordering is needed yet). If added: lock wallets in ascending `id` order.
* **Refund goes back to the wallet’s available balance** only (no refund to a card/bank).
* **Reservations**: a reference can be reserved once forever (`wallet_reservation_ref_uq`); expiry is a method (`service.releaseExpired`) + admin button, **not scheduled** — add a scheduler/cron (Render cron job calling the admin endpoint is not possible without a session; call the service from a small job script instead) before relying on expiry.
* **Frozen** wallets still allow settling what already exists (release, capture, refund, pending results) and admin deposits; they block customer actions and new debit/reserve.
* **Replays return the original response**, so the `wallet` balances inside a replay are those of the original moment.
* **Audit** uses the Stage 3A global hash chain (one advisory lock): wallet writes are serialised at the audit step. Fine for sandbox volumes; revisit for production load.
* Registration never fails because of the wallet (savepoint). If provisioning fails the wallet is created on first access and the failure is logged.
* `customers.status = 'closed'` is treated as a closed wallet if that status is ever introduced.

## 5. Preparing for Toman Cash (Stage 3C) — what is ready, what is not
Ready: provider interface and disabled placeholder (`server/ledger/providers/index.js`), `wallet_payment_intents` (pending deposit ⇄ intent), `wallet_provider_events` (unique `(provider,event_id)` inbox for callbacks), `deposit_pending → pending_confirm/cancel` flow already used by the sandbox, `provider`/`provider_ref` columns on ledger rows, the DB already accepts `'tomancash'` as a provider value, fail-closed config (`WALLET_PAYMENT_PROVIDER` ≠ `sandbox` switches the wallet off).
Not done (deliberately): no credentials, no HTTP calls, no callback route, no signature verification, no reconciliation job, no real-money environment (`environment = 'sandbox'` is a CHECK constraint — moving to real money needs a **new migration** and a security review).
Suggested path: (1) adapter implementing `createCharge/verifyCallback/inquire`; (2) public callback route that stores the raw event in `wallet_provider_events`, verifies the signature, then calls `service.resolveDepositIntent` with a `system` actor; (3) reconciliation job comparing pending intents with provider inquiry; (4) a separate real-money environment, limits, and external audit.

## 6. Running and testing
```
npm run test:available      # accounts + airport UI + all wallet tests (no database needed)
npm run test:wallet         # ledger logic/concurrency (131) + HTTP/authorization (113) + migrations/rollback (55)
DATABASE_URL=… npm run test:wallet-live   # REAL PostgreSQL: runs the SQL, constraints, concurrency (NOT executed in Part 1: no PostgreSQL was available)
npm run wallet:verify       # read-only integrity check against the real database
```
**First thing to do in Part 2 (if a PostgreSQL is available): run `test:wallet-live` and fix anything it finds.** The SQL has been reviewed but never executed by the Part 1 developer.
Known gaps in the repository you received (pre-existing, not caused by Part 1): `npm test` fails because `tests/test.js`, `test_v5.js`, `test_server.js`, `test_charter724.js`, `test_wallet.js` and `tools/check-live.js`, `tools/make-admin-hash.js`, `tools/summarize-swagger.js`, `docs/charter724-openapi.json` are referenced by `package.json` but **not in the repository**. Obtain them from the owner before changing flight/rates code. Part 1 did not touch flight, hotel, taxi or mobile code.

## 7. Local development quick start
```
npm install
# .env (never commit): DATABASE_URL, SESSION_PEPPER (32+ chars), DB_SCHEMA=sandbox, WALLET_ENV=sandbox, MAIL_MODE=sandbox,
#   WALLET_ADMIN_USER, WALLET_ADMIN_PASSWORD_HASH, WALLET_ADMIN_SECRET (see .env.example)
npm start         # migrations 0003+0004 are applied automatically when DB_AUTO_MIGRATE is not "false"
```
Sandbox e-mails (activation links) appear in the admin page “sandbox mailbox”. Create a customer, activate, log in, then `GET /api/wallet/me`.
