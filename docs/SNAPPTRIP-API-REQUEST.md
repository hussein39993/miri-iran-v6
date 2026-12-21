# What Miri Iran needs from Snapp Trip (R7.0)

Everything internal is built and tested against a local simulator that follows the official flight Swagger. Switching to the real
Snapp Trip sandbox and later production is configuration only (no re-structuring): see docs/SNAPPTRIP-INTEGRATION.md.

## 1. Flights (domestic + international) — sandbox first
| # | Item | Why we need it | Where it plugs in |
|---|---|---|---|
| F1 | **Sandbox agency account** with search, book, issue, inquiry, penalty and cancel rights | turn the 5 DOC_VERIFIED operations into SANDBOX_VERIFIED | `SNAPPTRIP_FLIGHT_SANDBOX_API_KEY` (Render secret) |
| F2 | **Funded sandbox agency balance** | `issue` is refused (HTTP 402) without balance | — |
| F3 | Confirmation of the sandbox host `b2bapiv2.st-beta.dev/flight` (or the new one) | the client only accepts the allow-listed host | `server/providers/snapptrip-flight.js`, vendored `core.js` |
| F4 | Meaning of cancellation `reasonId` 1-5 | we send `1` today (configurable) | `cancelReasonId` |
| F5 | **Ticket-to-passenger mapping** in `inquiry` (or documented rule) | partial cancellation is refused until then | `cancel()` |
| F6 | Whether `book` accepts a **client reference** | without it a lost `book` answer needs an operator (works, slower) | `lookup()` |
| F7 | Refund timeline after `cancellations/submit` (REFUNDING -> REFUNDED) and how the agency is credited | reconciliation report | admin reports |
| F8 | Rate limits, timeouts, retry policy, IP allow-listing | transport limits (today 30/min, 2 parallel, 20 s) | transport config |
| F9 | Callbacks/webhooks offered? signature and retry rules | optional; recovery works by polling `inquiry` | — |
| F10 | Production credentials, **contract** (commission %, settlement, invoicing), production host | live sales | owner approval + Go/No-Go |

## 2. Hotels — blocked until these arrive
| # | Item |
|---|---|
| H1 | **Official hotel API Swagger/OpenAPI** (request/response schemas for cities, hotels, rooms, availability, cancellation rules, booking create/lock/confirm/status, cancellation inquiry/create/accept) |
| H2 | **Isolated hotel sandbox host** + sandbox key (the vendored config refuses every hotel host today) |
| H3 | HTTP methods of `lock` and `confirm`, voucher format, price validity window, currency (IRR/IRT) |
| H4 | Cancellation penalty rules per room and how refunds reach the agency |
| H5 | Images/geo-coordinates licence for hotel content (for the map and photos) |
Interface ready: `server/providers/hotel-port.js`. Meanwhile hotels run as **assisted requests** (staff confirm, no payment).

## 3. Snapp Taxi (separate product)
| # | Item |
|---|---|
| T1 | Partner API access (ride estimate, request, status, cancel) and its terms for a third-party app |
| T2 | Supported cities (Iran only?) and payment model (cash/driver vs. corporate account) |
Meanwhile taxi runs as **assisted requests** (`server/taxi`, staff arrange the ride, fare paid to the driver).

## Never
No real booking, issue or payment happens until the owner approves a Go/No-Go GO for that provider. Charter724 is not used.
