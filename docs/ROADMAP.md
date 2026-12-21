# Miri Iran V6 — roadmap (updated R7.0, 2026-12-21)

Owner decision 2026-12-21: **Snapp Trip = primary provider** (domestic + international flights, hotels). **Charter724 excluded.**
Real bookings, payments and any cost only with the owner's approval.

## Done
| Area | Status |
|---|---|
| Accounts, unified login, roles (Super Admin, Admin, Employee, Agent, Customer), MFA, session revocation | ✅ tested (local + Neon) |
| Wallet ledger (hold/capture/release/refund), idempotency, recovery of unknown outcomes | ✅ |
| Central admin panel (staff, customers, bookings, VPN, hotels, providers, reports incl. commissions, audit, system) | ✅ |
| Backup (encrypted, verified) + Neon project restored + staging DB | ✅ |
| Render staging service (free, sandbox) | ✅ created, waits for owner secrets |
| Hotels: assisted requests + notifications | ✅ |
| **Snapp Trip flights (sandbox): search, price/availability re-check, book, issue, inquiry, penalty, cancel + wallet + commissions** | ✅ R6.7 (simulator with official shapes) |
| Provider registry (more suppliers later), hotel provider interface | ✅ R6.7 |
| Customer flight booking screens (search to cancel), AR/FA/EN, phone + desktop | ✅ R6.8 (simulator; E2E browser test) |
| Owner-managed commission setting (audited, history) + admin commission card | ✅ R6.8 |
| Staging test switch (simulated bookings + owner sandbox test funds only) | ✅ R6.8 |
| R6.9 owner-only production on Neon (by the owner) | ✅ live |
| Telecom top-up + internet (sandbox), assisted taxi, e-ticket PDF ar/fa/en, flight filters, hotel filters, staff cancel/print, profit report, payment gateway port | ✅ R7.0 |

## Next (in order) — external or owner decisions only
1. Owner chooses the production scope (docs/RELEASE-R7.0-PLAN.md options A/B/C) -> backup -> 0012/0013 -> deploy R7.0.
2. Snapp Trip flight sandbox account -> run the real sandbox (switch `SNAPPTRIP_TRANSPORT` off simulator) -> production contract.
3. Snapp Trip hotel API docs -> hotel adapter on `server/providers/hotel-port.js` -> wallet-paid hotel bookings.
4. Payment gateway, telecom supplier, VPN provider, mail provider, map licence (docs/EXTERNAL-BLOCKERS.md).
5. Commercial launch after a GO.

## Not planned
- Charter724 integration (excluded 2026-12-21). Code kept, unused.
