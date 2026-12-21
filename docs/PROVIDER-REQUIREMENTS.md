# Providers — decision and external requirements (R6.7)

**Owner decision 2026-12-21:**
- **Snapp Trip is the primary provider** for domestic flights, international flights and hotels.
- **Charter724 is excluded** from the development plan: no further integration work. Its code (`server/charter724/`) stays in the
  repository for history and is not used by bookings; `BOOKING_MODE=charter724` is refused with a clear message.
- The provider layer stays open for more suppliers later (`server/providers/registry.js`, flight `ProviderPort`, hotel `HotelProviderPort`).
- Real bookings, real payments and any cost need the owner's approval. Everything below runs in **sandbox** only.

Real booking stays OFF (`BOOKINGS_ENABLED=false`) on every environment until the owner approves.

## Snapp Trip — flights (domestic + international)
Built and tested (R6.7) against a local simulator with the official response shapes; see `docs/SNAPPTRIP-INTEGRATION.md`.

| Operation | Endpoint (official Swagger) | Evidence | Our use |
|---|---|---|---|
| Search | `POST /api/v1/search` | SANDBOX_VERIFIED (R5.3.2) | `POST /api/bookings/search` |
| Book | `POST /api/v1/book` | DOC_VERIFIED | reserve: price re-checked against the quote |
| Issue | `POST /api/v1/issue` | DOC_VERIFIED | ticket, confirmed only by inquiry `SUCCEED` |
| Inquiry | `GET /api/v1/inquiry/{bookId}` | DOC_VERIFIED | confirmation + recovery |
| Penalty | `POST /api/v1/cancellations/penalty` | DOC_VERIFIED | real airline fee before cancelling |
| Cancel | `POST /api/v1/cancellations/submit` | DOC_VERIFIED | cancellation, then wallet refund |

Still needed from Snapp Trip (blocking real use):
1. **Sandbox agency account** with booking rights (book/issue/cancel) and a funded test agency balance, so the DOC_VERIFIED steps can be run for real in the sandbox.
2. **Official confirmation of open points:** meaning of cancellation `reasonId` 1-5; how tickets map to passengers (needed for partial cancellation);
   whether `book` accepts a client reference (without it, a lost `book` answer needs an operator); refund timing after `submit` (REFUNDING -> REFUNDED).
3. **Production credentials and contract** (commission terms, settlement, agency balance top-up, invoicing), IP allow-listing policy if any.
4. Callbacks/webhooks: offered or not; signature and retry policy.

## Snapp Trip — hotels
Blocked until the **official hotel Swagger** and an **isolated hotel sandbox host** are provided. The supplied PDF lists the paths
(cities, hotels, rooms, availability, booking create/lock/confirm/status, cancellation rules/inquiry/create/accept/reject) but not the
HTTP methods of lock/confirm or the response shapes. The interface is ready (`server/providers/hotel-port.js`); hotels run in
**assisted** mode meanwhile (staff confirm outside the platform, no payment).

## Commissions
- **Platform fee** (our markup): `BOOKING_PLATFORM_FEE_TYPE` = none | fixed | percent (`BOOKING_PLATFORM_FEE_TOMAN` / `BOOKING_PLATFORM_FEE_BPS`), stored per booking.
- **Supplier commission**: Snapp Trip `totalCommission` (agency commission) stored in each booking's price snapshot.
- Admin report "العمولات" sums both per provider for issued bookings. Settlement with Snapp Trip needs the contract (point 3 above).

## Charter724 (excluded)
Excluded by the owner on 2026-12-21. Previously integrated: login, airport list and availability search from its OpenAPI file. Not used, not extended.

## VPN (CP7)
No licensed provider yet. Needed: provider API, legal permission for the target markets, pricing in IQD and IRT, refund policy. Sales stay disabled.

## Payments (wallet top-up)
Wallet top-up is sandbox only. A licensed payment partner with signed webhooks is required before real money. No real-money code path is enabled.
