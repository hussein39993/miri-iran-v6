# Snapp Trip integration (R6.7-R6.8, sandbox)

## Design
```
customer ── /api/bookings/search ─► SnappTripFlightProvider.search ─► Snapp Trip /api/v1/search
         ── /api/bookings/quote  ─► cached offer (10 min)           (supplier fareSourceCode never leaves the server)
         ── /api/bookings        ─► wallet HOLD (one DB transaction) ─► book (price re-check) ─► issue ─► inquiry SUCCEED ─► CAPTURE
         ── /api/bookings/{no}/cancel ─► penalty (all routes) ─► submit ─► wallet REFUND (total − airline penalty − kept fees)
recovery ── unknown answers keep the hold; inquiry by our stored bookId resolves them; no bookId -> operator (admin panel)
```
- Provider code: `server/providers/snapptrip-flight.js` over the vendored client `r532-preview/vendor` (not modified).
- Registry: `server/providers/registry.js` (`BOOKING_MODE` = mock | assisted | snapptrip_sandbox; charter724 refused).
- Database: migration `0010` (ops track) allows provider value `snapptrip_sandbox` only and adds `booking_passengers.provider_profile_enc`
  (gender, nationality, national id, passport country/issue date, contact phone; AES-256-GCM, bound to the passenger id).
- Money: integers in toman. IRR -> toman rounds customer prices UP and the supplier commission DOWN.

## Safety rules (enforced in code and tests)
1. Sandbox only: production mode and production hosts are refused; only the allow-listed sandbox host is accepted.
2. Mutations (book/issue/cancel) need `SNAPPTRIP_SANDBOX_MUTATIONS_APPROVED=true`; otherwise the transport gate is closed.
3. `BOOKINGS_ENABLED=false` everywhere until the owner approves; the database refuses any real-provider value.
4. Price: if Snapp Trip asks more at `book` than we quoted, the booking fails and the wallet hold is released (the unissued booking expires at Snapp Trip).
5. Ticket: an `issue` 200 is not a ticket; only inquiry `SUCCEED` captures money. `FAILED` for our bookId releases; anything else waits.
6. Cancel: penalties for every route are read first; unknown/ineligible -> nothing is submitted. Partial cancellation is refused until
   Snapp Trip documents the ticket-to-passenger mapping.
7. No secret, key, supplier code or passenger document appears in responses, logs or the admin status.

## Configuration (sandbox; values go in Render environment, never in GitHub)
`BOOKINGS_ENABLED`, `BOOKING_MODE=snapptrip_sandbox`, `BOOKING_PII_KEY`, `BOOKING_PLATFORM_FEE_TYPE` / `_BPS` / `_TOMAN`,
`SNAPPTRIP_MODE=sandbox`, `SNAPPTRIP_FLIGHT_ENABLED=true`, `SNAPPTRIP_SANDBOX_READ_APPROVED=true`, `SNAPPTRIP_SANDBOX_MUTATIONS_APPROVED=true`,
`SNAPPTRIP_FLIGHT_SANDBOX_BASE_URL` (allow-listed sandbox host), `SNAPPTRIP_FLIGHT_SANDBOX_API_KEY` (from Snapp Trip).

## Staging demo: simulator transport (R6.8)
Until Snapp Trip provides a sandbox agency account, staging runs the SAME provider code path with `SNAPPTRIP_TRANSPORT=simulator`
(`server/providers/snapptrip-sim.js`, official response shapes, fictional offers). Refused unless the wallet is in sandbox mode; offers and bookings are
labelled simulated in the API and in the customer screens; the admin "providers" card shows `simulator (fictional offers, staging demo)`.
Switching to the real Snapp Trip sandbox later = remove `SNAPPTRIP_TRANSPORT` and add the Snapp Trip sandbox variables (keys entered by the owner).

## Customer screens (R6.8)
`r532-preview/public/js/flights-book.js` on `#/s/flight`: search (one-way/return, passengers, cabin) -> results -> quote (fare, commission, total, wallet
balance) -> passenger form (name as on passport, birth date, gender, nationality, Iranian national id, passport number/expiry/issue date/country, contact
phone) -> pay from the wallet (Idempotency-Key reused on retry) -> ticket number -> "my bookings" -> cancel (penalty + refund shown). AR/FA/EN, phone first.

## Tests
- `tests/test_providers.js` (in `test:all`): decision, readiness, offer expiry, validation before any call, price rise, issue refusal/pending,
  lost answers, partial/unknown-penalty refusal, hotel adapter blocked.
- `tests/live/test_booking_snapptrip_live.js` (PostgreSQL 18 + HTTP API): 13 scenarios incl. wallet capture once, commissions report,
  penalty refund, recovery to ticketed and to released. Mutation-checked (price check, authoritative failure).
- The Snapp Trip API in tests is `tests/helpers/snapp-sim.js` (no network). Real sandbox runs need the agency account (PROVIDER-REQUIREMENTS.md).
