# Stage 3C milestone 2 - wallet-paid bookings (SANDBOX) - technical notes

Provider modes: `mock` and `assisted` only. No Charter724 booking, ticketing, payment, cancellation or callback is called or assumed. No CAPTCHA or provider control is touched.

## Switching it on (off by default: with nothing set, `/api/bookings*` behaves exactly as before)
Server environment (never commit values): `BOOKINGS_ENABLED=true`, `BOOKING_PII_KEY=<64 hex chars>` (32-byte key; generate with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`), `BOOKING_MODE=mock|assisted`, plus the wallet already in sandbox (`WALLET_ENABLED=true`, `WALLET_ENV=sandbox`) and the accounts settings.
Optional: `BOOKING_HOLD_SECONDS` (60-3600, default 900), `BOOKING_PLATFORM_FEE_TYPE=none|fixed|percent` with `BOOKING_PLATFORM_FEE_TOMAN` / `BOOKING_PLATFORM_FEE_BPS` (default none = 0), `BOOKING_PLATFORM_FEE_REFUNDABLE=true|false`, `BOOKING_MAX_PASSENGERS` (1-9), `BOOKING_WRITES_PER_MIN` (6), `BOOKING_READS_PER_MIN` (60), `BOOKING_PASSPORT_MIN_MONTHS` (6), `BOOKING_STALE_SECONDS` (120).
Losing `BOOKING_PII_KEY` makes stored passport numbers unreadable; rotating it needs a re-encryption step (not built).

## API (customer session `Authorization: Bearer <token>`; the customer always comes from the session)
`POST /api/bookings/quote`, `POST /api/bookings` (header `Idempotency-Key`), `GET /api/bookings`, `GET /api/bookings/BK-XXXXXXXX`, `POST /api/bookings/BK-XXXXXXXX/cancel` (header `Idempotency-Key`). Another customer's booking is always `404`.

## Money flow (every arrow that moves money is ONE database transaction together with the booking row and the audit row)
create: balance check + `reserve` (wallet) + booking + passengers + audit -> `funds_held` | submit: provider booking (no transaction open) -> `reserved` (hold extended 24 h) | ticket: provider ticket (no transaction open) -> `capture` + `ticketed` | definite failure -> `release` + `failed` | unknown answer -> status `*_unknown` + hold extended to 30 days in the same transaction (funds never become available) | cancel: provider cancel (no transaction open) -> `refund` of the cancelled passengers only + passengers marked + status | recovery: crash / unknown -> lookup -> resolve; never resubmits, never releases by guessing.
The wallet service is used through a ledger instance bound to the open transaction, so **no file of the Stage 3B ledger was modified**.

## Corrections made in this milestone
* M1 `computeRefund` deducted the non-refundable platform fee from the FARE instead of simply not refunding the fee (customer paid fare + fee). Fixed here (`server/booking/fees.js`, tests updated). The M1 package itself stays unchanged as the baseline and still contains this defect, which is not reachable there (nothing in M1 calls it).
* The mocked tests found a race: concurrent cancellations did not lock the booking row. Fixed (row lock before validation).
* A booking whose wallet hold ran out before submission (server down) is never sent to the provider (`expired`).

## Known limitations / outstanding (nothing hidden)
1. **All real-PostgreSQL M2 SQL is unverified** (`tests/live/test_booking_m2_live.js`, `store.js`, migration 0006, rollback tool changes): NOT RUN by the author.
2. No background worker yet: `recover()` exists and is tested but nothing calls it on a timer (M3). Until then recovery is run manually / by tests.
3. No operator / admin endpoints: `awaiting_operator`, `needs_operator`, `*_unknown` that recovery cannot resolve wait for M3 (evidence, reason, approval flow D5).
4. Ticket issuance runs automatically right after the provider reservation in mock mode; assisted mode stops at `awaiting_operator`.
5. Pre-ticket cancellation is not replay-idempotent by key (a repeat gets BOOKING_NOT_CANCELLABLE); post-ticket cancellations are idempotent by key. No money can be duplicated either way.
6. The mock offer catalogue (`MOCK-*`) is FICTIONAL sandbox data and is labelled `fictional: true`; real search results are not connected to booking yet.
7. Platform fee and refund policy come from environment variables; the admin-panel screen (D3) is M4. Passenger data validation is generic (names, dates, passport number, 6-month validity for international flights); provider-required extra fields are unknown until official documentation exists.
8. The agency-balance / revenue / provider-deduction accounting (design in STAGE3C-DESIGN-V2.md) is not implemented: it waits for official Charter724 answers.
9. Homepage (clocks, flags, shrine photo, three designs) is M6; no image has been fetched or licensed yet.
