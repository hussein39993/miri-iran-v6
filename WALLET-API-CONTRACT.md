# WALLET-API-CONTRACT (Stage 3B Part 1 — SANDBOX only)

Build: `2026-11-28-wallet-3b-part1`. Everything in this document moves **test money only**. Real payments do not exist in this version
(`WALLET_ENV=sandbox`, `WALLET_PAYMENT_PROVIDER=sandbox`; the Toman Cash gateway is a disabled placeholder).

## 1. Currency rules (read first)

| Rule | Detail |
|---|---|
| Currency | **Iranian Toman, code `IRT`**, the only currency. `1 toman = 10 rial`. Rial (`IRR`) is **never** accepted or stored. |
| Amount type | A **JSON integer** (number). Never a string (`"100"` is refused), never a fraction (`10.5` is refused), never `0` or negative. |
| Field names | Every money field ends in `Toman`: `amountToman`, `availableToman`, `reservedToman`, `pendingToman`, `totalToman`, `remainingToman` ... |
| Currency echo | Every wallet / transaction / reservation / intent object carries `"currency": "IRT"`. A request may send `"currency": "IRT"`; any other value → `400 CURRENCY_MISMATCH`. |
| Limits | One movement: 1 … 100,000,000,000 toman. One balance bucket: ≤ 10,000,000,000,000 toman. Both are exact in JavaScript (`Number.isSafeInteger`). Admin sandbox cap per request: `WALLET_ADMIN_MAX_AMOUNT_TOMAN` (default 50,000,000). |
| Display | Format in the browser (e.g. `150,000 تومان`). Never send formatted strings to the API. |
| Rial from providers | The flight provider returns rial; `server/currency.js` converts it. **The wallet never converts**: send toman only. |

### Balances
| Field | Meaning |
|---|---|
| `availableToman` | Spendable now. |
| `reservedToman` | Held for a purchase in progress (taken from available). Returns to available on `release`, is consumed on `capture`. |
| `pendingToman` | Incoming money not yet usable (a deposit waiting for a payment result). Becomes available on `pending-confirm`, disappears on `pending-cancel`. |
| `totalToman` | `available + reserved` (what the customer owns). Pending is **not** included. |

## 2. Conventions

* Base URL: the Render backend (same host as `/api/flights/search`). JSON only: `Content-Type: application/json`. Only `GET` and `POST` are used.
* Success: HTTP `200` + JSON body. Failure: HTTP 4xx/5xx + `{ "error": { "code": "...", "message": "...", "fields": { ... } } }` (`fields` optional). **Switch on `error.code`, never on `message`.**
* Unknown JSON fields are refused (`400 VALIDATION`, `fields.<name> = "unknown_field"`). Customers can never name a wallet: it always comes from the session.
* Timestamps: ISO-8601 UTC strings. IDs: UUID v4 strings. `customerNo`: `MI-XXXXXXXX`.
* `environment` is always `"sandbox"`. Show a visible “test money” notice in the UI.

### Idempotency (required on every money `POST`)
* Send `Idempotency-Key: <8-100 chars of A-Z a-z 0-9 _ . : ->` (or `"idempotencyKey"` in the JSON body). Generate **one key per user intention** (e.g. `crypto.randomUUID()` when the form opens) and **reuse it for retries** of that same click.
* Same key + same request → the stored first answer again with `"idempotentReplay": true`. Money moved once. The replayed answer shows the balances as they were at the original moment.
* Same key + different request → `422 IDEMPOTENCY_KEY_REUSED`. Missing → `400 IDEMPOTENCY_KEY_REQUIRED`. Bad format → `400 INVALID_IDEMPOTENCY_KEY`.
* Two requests with the same key at the same time: the second waits for the first, then gets its answer.
* **Failed requests are not remembered**: after an error you may retry with the same key once the cause is fixed.
* Keys are scoped per caller (a customer's key never collides with an admin's).
* `status` (admin) is naturally repeatable and needs no key.
* Business `reference` (`{ "type": "booking", "id": "BK-1001" }`; type `a-z0-9_` 2-30 chars, id `A-Za-z0-9_.:-` 1-100) is a second guard: a **debit / deposit / pending-deposit** with the same reference can exist only once per wallet (`409 DUPLICATE_REFERENCE`), and a reservation reference only once (`409 DUPLICATE_RESERVATION`). To retry a cancelled booking use a new reference (e.g. `BK-1001-r2`).

## 3. Authentication & authorization

| Caller | How | Can do |
|---|---|---|
| **Customer** | `Authorization: Bearer <token>` from `POST /api/auth/login` (Stage 3A). CORS-enabled (GitHub Pages origin). | Read **own** wallet / ledger / reservations. Add **sandbox** money (capped). Start a sandbox deposit intent. Nothing else. |
| **Admin (finance)** | Same-origin cookie `mi_admin` (from `POST /api/admin/login`), plus header `X-Miri-Admin: 1` on every `POST`. **No CORS**: the admin page must be served by the backend. | Everything in §5 (reads and money operations), limited by `WALLET_FINANCE_ADMINS`, `WALLET_ADMIN_MONEY_OPS`, `WALLET_ADMIN_MAX_AMOUNT_TOMAN`. A `reason` (3-200 chars) is mandatory on every admin write and stored in the ledger + audit log. |
| **System** | Internal code only (`actor {type:'system'}`): booking flow, expiry job, future gateway adapter. No HTTP. | Same operations as admin, without the admin cap. |

Customers cannot debit, reserve, release, capture, refund, confirm/cancel pending, freeze, or choose another wallet — those routes do not exist for them (`404`). A customer token on an admin route → `401 NOT_LOGGED_IN`; an admin cookie on a customer route → `401 SESSION_INVALID`.

Account / wallet status effects:

| State | Customer reads | Customer self-deposit / intent | Admin debit, reserve | Admin deposit, release, capture, refund, pending-* |
|---|---|---|---|---|
| active | ✔ | ✔ | ✔ | ✔ |
| customer `restricted` | ✔ | ✘ `ACCOUNT_RESTRICTED` | ✔ | ✔ |
| customer `suspended` or wallet `frozen` | ✔ (suspended: login is blocked by Stage 3A) | ✘ | ✘ `WALLET_FROZEN` | ✔ |
| customer `closed` or wallet `closed` | ✔ | ✘ `WALLET_CLOSED` | ✘ | ✘ `WALLET_CLOSED` |

## 4. Customer endpoints

### Object shapes
```jsonc
// wallet
{ "id": "uuid", "customerNo": "MI-AB12CD34", "currency": "IRT", "currencyUnit": "toman", "status": "active|frozen|closed", "statusReason": null,
  "availableToman": 150000, "reservedToman": 20000, "pendingToman": 0, "totalToman": 170000, "version": 7, "environment": "sandbox",
  "createdAt": "…", "updatedAt": "…" }
// transaction (customer view; the admin view adds actorType, actorId, idempotencyKey, provider, providerRef)
{ "id": "uuid", "seq": 7, "kind": "deposit|deposit_pending|pending_confirm|pending_cancel|debit|reserve|release|capture|refund",
  "amountToman": 5000, "currency": "IRT",
  "effect":       { "availableToman": 5000, "reservedToman": 0, "pendingToman": 0 },   // signed change of each bucket
  "balanceAfter": { "availableToman": 155000, "reservedToman": 20000, "pendingToman": 0 },
  "reference": { "type": "booking", "id": "BK-1" } | null, "reservationId": "uuid"|null, "relatedTransactionId": "uuid"|null,
  "description": "text"|null, "environment": "sandbox", "createdAt": "…" }
// reservation
{ "id": "uuid", "currency": "IRT", "amountToman": 20000, "capturedToman": 5000, "releasedToman": 0, "remainingToman": 15000,
  "status": "active|settled", "reference": {…}|null, "expiresAt": "…"|null, "createdAt": "…", "updatedAt": "…" }
// payment intent (sandbox gateway simulation)
{ "id": "uuid", "provider": "sandbox", "currency": "IRT", "amountToman": 4000, "status": "pending|succeeded|failed|cancelled|expired",
  "providerRef": "sbx_…"|null, "depositTransactionId": "uuid", "resolutionTransactionId": "uuid"|null, "createdAt": "…", "resolvedAt": null }
```
Transaction effects by `kind` (fixed, also enforced by the database): `deposit` +available · `deposit_pending` +pending · `pending_confirm` −pending +available · `pending_cancel` −pending · `debit` −available · `reserve` −available +reserved · `release` −reserved +available · `capture` −reserved · `refund` +available.

### `GET /api/wallet/me`
`200` → `{ "wallet": {…}, "limits": { "sandboxSelfDeposit": { "enabled": true, "maxPerRequestToman": 1000000, "dailyToman": 5000000 }, "maxTransactionToman": 100000000000 }, "notice": "sandbox: test money only, no real payments" }`.
The wallet is created automatically at registration (and on first access for older customers), so this never returns “no wallet”.

### `GET /api/wallet/me/transactions?limit=25&before=<seq>`
`limit` 1-100 (default 25), `before` = the `nextBefore` of the previous page. Newest first.
`200` → `{ "currency": "IRT", "transactions": [ … ], "nextBefore": 12 | null }` (`null` = last page).

### `GET /api/wallet/me/transactions/<transaction-uuid>`
`200` → `{ "transaction": {…} }`. Someone else's id, an unknown id or a malformed id → `404`.

### `GET /api/wallet/me/reservations`
`200` → `{ "currency": "IRT", "reservations": [ … active only … ] }`.

### `POST /api/wallet/me/sandbox-deposit`  (Idempotency-Key required)
Body `{ "amountToman": 25000 }` (optional `"currency": "IRT"`). Adds sandbox test money to the **available** balance. Per-request cap `WALLET_SELF_DEPOSIT_MAX_TOMAN`, rolling 24-hour cap `WALLET_SELF_DEPOSIT_DAILY_TOMAN` (counts deposits and intents).
`200` → `{ "transaction": {…}, "wallet": {…}, "idempotentReplay": false }`.

### `POST /api/wallet/me/deposit-intents`  (Idempotency-Key required)
Body `{ "amountToman": 40000 }`. Simulates a gateway payment that is not finished yet: creates a **pending** deposit (`pendingToman` grows). It stays pending until an admin resolves it (§5). This is the exact flow the Toman Cash integration will use.
`200` → `{ "intent": {…}, "transaction": {…kind "deposit_pending"…}, "wallet": {…}, "idempotentReplay": false }`.

## 5. Admin endpoints (same-origin cookie; `POST` needs `X-Miri-Admin: 1`)

Reads (`GET`): 
* `/api/admin/wallets?q=<customerNo|e-mail part|name part>&limit=25` → `{ currency, wallets: [ wallet + customerStatus ] }`
* `/api/admin/wallet?customerNo=MI-…` → `{ wallet, customerStatus, reservations: [ active ] }`
* `/api/admin/wallet/transactions?customerNo=MI-…&limit=25&before=<seq>` → like the customer list, **admin view** of each row
* `/api/admin/wallet/integrity?customerNo=MI-…` → `{ walletId, customerNo, ok, issues: [], ledgerEntries }` — recomputes one wallet from its ledger
* `/api/admin/wallet/integrity?limit=100&after=<walletId>` → `{ ok, walletsChecked, ledgerEntriesChecked, problems: [ {walletId, customerNo, issues} ], nextAfter }`

Writes (`POST`, all need `Idempotency-Key` unless noted, all need `"reason"`, all answer `{ transaction, wallet, idempotentReplay, … }`):

| Route | Body | Effect / extra answer |
|---|---|---|
| `/api/admin/wallet/deposit` | `customerNo, amountToman, reason, reference?` | +available (sandbox money) |
| `/api/admin/wallet/debit` | `customerNo, amountToman, reason, reference` (**required**) | −available. `409 INSUFFICIENT_FUNDS` if too little. |
| `/api/admin/wallet/reserve` | `customerNo, amountToman, reason, reference` (**required**), `expiresInSec?` (60-2,592,000; default 900) | available→reserved; also returns `reservation` |
| `/api/admin/wallet/release` | `reservationId, reason, amountToman?` (default: all remaining) | reserved→available; returns `reservation` |
| `/api/admin/wallet/capture` | `reservationId, reason, amountToman?` (default: all remaining) | reserved consumed (the purchase is paid); returns `reservation`. Partial capture + later release of the rest is allowed. |
| `/api/admin/wallet/refund` | `transactionId` (a `debit` or `capture`), `reason, amountToman?` (default: all still refundable) | +available. Total refunds ≤ the original amount. |
| `/api/admin/wallet/pending-deposit` | `customerNo, amountToman, reason, reference?` | +pending |
| `/api/admin/wallet/pending-confirm` | `transactionId` (the `deposit_pending`), `reason` | pending→available, once |
| `/api/admin/wallet/pending-cancel` | `transactionId`, `reason` | pending removed, once |
| `/api/admin/wallet/deposit-intents` | `customerNo, amountToman, reason, provider?="sandbox"` | like the customer intent; `provider:"tomancash"` → `503 PROVIDER_DISABLED` |
| `/api/admin/wallet/deposit-intents/resolve` | `intentId, outcome: "succeeded"\|"failed"\|"cancelled", reason, providerRef?` | succeeded = confirm pending; failed/cancelled = cancel pending; returns `intent` |
| `/api/admin/wallet/status` *(no key)* | `customerNo, status: "active"\|"frozen"\|"closed", reason` | `{ wallet }`. Closing needs all balances 0 (`409 WALLET_NOT_EMPTY`). |
| `/api/admin/wallet/reservations/release-expired` *(no key)* | `{}` | `{ found, released, skipped }` — manual run of the expiry job |

### Health
`GET /api/health/wallet` (public) → `{ enabled, configured, status: "ready|starting|disabled|error", environment: "sandbox", currency: "IRT", currencyUnit: "toman", paymentProvider: "sandbox", realPayments: false, adminMoneyOps, selfDeposit }`.
`GET /api/health/db` (Stage 3A) now reports `migrations.applied: 4` after the upgrade.

## 6. Error codes

| HTTP | Code | When |
|---|---|---|
| 400 | `VALIDATION` | Any invalid field (`fields.<name>` = `invalid`/`required`/`too_long`/`unknown_field`…) |
| 400 | `INVALID_JSON` | Body is not a JSON object |
| 400 | `INVALID_AMOUNT` | Not a safe integer / ≤ 0 / above 100,000,000,000 (`fields.amountToman` = `not_a_number`, `not_an_integer`, `not_positive`, `too_large`) |
| 400 | `CURRENCY_MISMATCH` | `currency` present and not exactly `IRT` |
| 400 | `IDEMPOTENCY_KEY_REQUIRED` / `INVALID_IDEMPOTENCY_KEY` | Missing / malformed key |
| 400 | `UNKNOWN_PROVIDER` | Unknown `provider` |
| 401 | `SESSION_INVALID` | Customer token missing, expired, revoked, or account blocked → sign in again |
| 401 | `NOT_LOGGED_IN` | Admin cookie missing/invalid |
| 403 | `FORBIDDEN` | Operation not allowed for this caller (e.g. customer targeting another wallet) |
| 403 | `CSRF_BLOCKED` | Admin POST without `X-Miri-Admin: 1`, or cross-origin |
| 403 | `FINANCE_NOT_AUTHORIZED` | Admin user not in `WALLET_FINANCE_ADMINS` |
| 403 | `ADMIN_MONEY_OPS_DISABLED` | `WALLET_ADMIN_MONEY_OPS=false` |
| 403 | `ACCOUNT_RESTRICTED` / `WALLET_FROZEN` / `WALLET_CLOSED` | See §3 |
| 403 | `SELF_DEPOSIT_DISABLED` | `WALLET_SANDBOX_SELF_DEPOSIT=false` |
| 404 | `NOT_FOUND`, `CUSTOMER_NOT_FOUND`, `WALLET_NOT_FOUND`, `TRANSACTION_NOT_FOUND`, `RESERVATION_NOT_FOUND`, `INTENT_NOT_FOUND` | Unknown route / record (also for records of other customers) |
| 405 | `METHOD_NOT_ALLOWED` | Wrong HTTP method |
| 409 | `INSUFFICIENT_FUNDS` | `fields: { availableToman, requestedToman }` |
| 409 | `BALANCE_LIMIT_EXCEEDED` | A bucket would exceed 10^13 toman |
| 409 | `RESERVATION_NOT_ACTIVE` / `RESERVATION_INSUFFICIENT` | Already settled / amount above `remainingToman` |
| 409 | `REFUND_EXCEEDS_ORIGINAL` / `REFUND_NOT_ALLOWED` | `fields.refundableToman`; only debit/capture can be refunded |
| 409 | `PENDING_ALREADY_RESOLVED` / `NOT_A_PENDING_DEPOSIT` / `INTENT_ALREADY_RESOLVED` | Pending flow misuse |
| 409 | `DUPLICATE_REFERENCE` / `DUPLICATE_RESERVATION` | Business reference already used |
| 409 | `WALLET_NOT_EMPTY` | Closing a wallet with money |
| 409 | `CONCURRENT_UPDATE` | Safety net lost a race; nothing changed — retry with the same key |
| 409 | `IDEMPOTENCY_IN_PROGRESS` | Same key still being processed — retry shortly |
| 409 | `LEDGER_INVARIANT` / `LEDGER_CONSTRAINT` | A database safety check refused the write (should never happen; report it). Nothing changed. |
| 422 | `IDEMPOTENCY_KEY_REUSED` | Key used for a different request |
| 422 | `LIMIT_EXCEEDED` / `DAILY_LIMIT_EXCEEDED` | Admin cap or sandbox self-deposit caps (`fields.remainingTodayToman`) |
| 429 | `RATE_LIMITED` | Per-customer / per-admin limit; honour `Retry-After` |
| 503 | `WALLET_DISABLED`, `WALLET_NOT_CONFIGURED`, `WALLET_STARTING`, `ACCOUNTS_NOT_CONFIGURED` | Server state; retry later (`WALLET_STARTING`) |
| 503 | `WALLET_UNAVAILABLE` / `WALLET_BUSY` | Database problem / lock wait — retry with the **same** Idempotency-Key |
| 503 | `PROVIDER_DISABLED` | Toman Cash (or any live provider) is not activated |

**Retry rule for the frontend:** on a network error, `5xx`, `WALLET_BUSY`, `CONCURRENT_UPDATE`, `IDEMPOTENCY_IN_PROGRESS`: retry with the **same** key. On `4xx` (other): do not retry; show the message for `error.code`. After `IDEMPOTENCY_KEY_REUSED`: create a new key.
