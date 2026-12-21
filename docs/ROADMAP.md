# Miri Iran V6 — roadmap (updated R6.8, 2026-12-21)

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

## Next (in order)
1. **Staging live:** owner enters secrets -> role sign-in tests on Render, admin panel, wallets, VPN sandbox, hotel requests.
2. **Snapp Trip sandbox account:** run search/book/issue/inquiry/penalty/cancel against the real Snapp Trip sandbox (turns DOC_VERIFIED into SANDBOX_VERIFIED).
3. Hotel booking screens + wallet payment for Snapp Trip hotels (after the hotel docs); customer booking history export; e-ticket PDF.
4. **Snapp Trip hotels** once the official hotel Swagger + sandbox host arrive: availability -> lock -> confirm -> voucher, cancellation, wallet + commissions.
5. **Database cutover to Neon** before 2026-12-27 (plan ready, owner approval).
6. **Commercial launch** only after: Snapp Trip contract + production credentials, licensed payment partner, owner approval, Go/No-Go = GO.

## Not planned
- Charter724 integration (excluded 2026-12-21). Code kept, unused.
