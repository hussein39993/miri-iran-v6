# Stage 3C design v2 (corrections + accounting design) - SANDBOX ONLY

> **2026-12-21 owner decision:** Snapp Trip is the primary provider; Charter724 is excluded. Where this design names Charter724, read "the provider" (see docs/SNAPPTRIP-INTEGRATION.md).


Supersedes the earlier plan wherever they differ. Status of milestone 1 is at the end. Nothing here talks to a real provider, a real payment system or real money.

## 1. Corrections to the first plan
| Item | Correction |
|---|---|
| C2 table (captcha) | **The first plan had YES/NO reversed.** Correct rule: *Does the provider's reservation flow need a captcha or another human step?* **YES or unknown -> assisted mode only** (an operator performs the step in the provider's own panel; our system never solves, relays, replays or bypasses a captcha or any provider security control). **NO (documented in writing) -> automated mode may be considered**, still gated by C3-C10. |
| Assisted mode conditions | Assisted mode is used when C2 is YES/unknown, **or** C3 (request key) and C4 (status lookup) are both unavailable, **or** the provider has not confirmed a test environment. It is the only provider mode implemented in Stage 3C. |
| Reservation vs ticket | Two states and two provider calls. `reserved` = seat held at the provider, money stays **held** in the wallet. `ticketed` = ticket really issued, money is **captured** only now. |
| Partial refund | Computed only from the amounts of the cancelled passengers (`computeRefund`), with the platform-fee share allocated by largest remainder so parts add up exactly. |
| Provider rules | Cancellation rule shape and rounding are **not documented in this project**; they are parameters (`minHoursBefore`, `percentBps`, rounding mode/unit). The shape the search adapter returns today (percent + text, no time threshold) is refused (`needsOperator`) instead of guessed. |
| Hold extension | One transaction: status change **and** reservation expiry extension, row-locked; the reservation stays `active` in the reserved bucket, so funds never become available. |
| Refund limit | App check under a row lock **plus** a database constraint trigger (`FOR NO KEY UPDATE`) as backstop. |
| Price increase | `priceCheck`: an increase needs the customer to confirm the exact new amount; a decrease is applied automatically. |
| Network in transactions | The provider is called with no database transaction open (tested); each repository function is one short transaction. |
| Crash after provider call | Intent committed first (`submitting`), result committed after. A stale `submitting` becomes `provider_unknown` and is **never submitted again**; lookup (if the provider has one) or an operator resolves it. |

## 2. Provider-independent architecture (as built in milestone 1)
`states.js` (state machine, also stored in the database) | `fees.js` (integer money rules) | `provider-port.js` (capabilities, unknown-outcome wrapper) | `mock-provider.js` | `submit.js` (submit, recovery, inbox) | `repo.js` (PostgreSQL) | migration `0005_bookings.sql` in its own track `server/db/migrations-3c` (Stage 3B migrations and their tests are untouched).
Provider modes allowed by the database: `mock`, `assisted`. A real-provider mode cannot be stored until a later migration deliberately allows it after written provider confirmation.

## 3. Sandbox accounting and reconciliation design (design only - nothing implemented)
We must not assume how Charter724 handles money. The design therefore keeps **five separate balance domains**, each reconcilable on its own:
1. **Customer wallets** (exists): available / reserved / pending, ledger-backed.
2. **Agency balance at the provider** (our deposit with Charter724): modelled as one *external asset account*, fed only by **recorded provider statements** (manual entry or an official report), never by guesses.
3. **Platform service fees / revenue**: an internal revenue account credited when a booking is captured and debited by refunds of fees.
4. **Provider deductions and refunds**: provider-side movements per booking (ticket cost, cancellation fee kept by the airline, refund returned to the agency balance).
5. **In-flight (pending/completed) positions**: per booking, which of the above has happened.
Planned structure (milestone 5, after the provider answers): a double-entry journal with accounts `customer_wallets_total`, `agency_balance_provider`, `platform_revenue`, `airline_payable`, `refunds_due`; every booking event posts balanced lines (sum = 0). Reconciliation compares: (a) wallet ledger vs customer wallet totals (exists), (b) booking states vs ledger actions, (c) provider statement vs `agency_balance_provider`, (d) per-booking money trail. Findings are recorded, never auto-corrected.
**Questions that must be answered officially before any real financial operation:** how is the agency account funded (bank transfer, gateway, credit line)? how is a ticket purchase deducted (at reservation or at ticketing)? where does a cancellation refund go (agency balance, bank, per-customer)? does the provider support separate customer wallets or only one agency balance? are there statements/reports and their format? currency and rounding of provider amounts? Until then these tables are **not created**.

## 4. Milestones (revised)
M1 (this delivery) foundation | M2 ledger wiring: hold / capture / release / refund inside the same transaction as the state change, booking API, ownership + role security, price-confirmation API | M3 worker (recovery sweep, expiry guard wiring), assisted-mode operator screens, evidence/approval flow (D5) | M4 cancellation, partial refunds, admin-configurable platform fee and refund policy shown before confirmation (D3), passengers and passport checks (D4) | M5 accounting design tables + reconciliation (only the parts that do not depend on provider answers) | M6 homepage A+B+C with real Baghdad/Tehran clocks (Intl, no hard-coded times), flags, licensed shrine photograph (licence and attribution recorded; **assets to be approved by you; none fetched yet**), AR/FA/EN, light/dark, mobile | M7 hardening, full regression, Arabic guides, deployment/rollback notes.
Every milestone ends with a stop for your approval. Provider-specific booking/cancellation/ticketing/payment stays blocked.

## 5. Milestone 1 status
Built and tested with mocks: state machine, money rules, mock provider, safe submit/recovery, provider inbox helper, SQL repository, migration 0005 + rollback, Windows runner fix. **Real PostgreSQL proof for 0005 and the repository: written (tests/live/test_booking_live.js) but NOT RUN by the author.**
