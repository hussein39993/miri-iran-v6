# External requirements for real flight / hotel booking (R6.3)

Real booking stays OFF (`BOOKINGS_ENABLED=false`). MockProvider bookings are sandbox only and are never shown as real tickets.
Everything that can be built without the providers exists and is tested (domain, wallet hold/capture/refund, idempotency,
unknown-outcome recovery, deadlock fix, partial refunds). What is missing comes from the providers and the business.

## Charter724 (flights)
Already integrated from the official OpenAPI file: two-step login (`/api/userPassBase64` -> `/api/Login`), airport list
(`/api/WebService/Airportlist`) and availability search (`/api/WebService/Available`). Not yet integrated:
1. **Official documentation for every booking step:** reserve/hold (lock a fare), passenger data format, issue ticket, ticket number / PNR retrieval,
   cancel, refund (full and partial, with airline penalties), booking status lookup by our request key.
2. **Idempotency:** does a repeated reserve with the same client reference return the same booking? (Our design depends on it or on a reliable lookup.)
3. **Timeouts and unknown outcomes:** how to query a booking whose answer was lost; is the lookup authoritative?
4. **Callbacks/webhooks:** offered or not; if offered, signature method and retry policy.
5. **Test (sandbox) agency credentials** and a test card/agency balance, separate from production.
6. **IP allow-listing:** `/api/showmyip` suggests they allow-list caller IPs. Render free outbound IPs are shared and can change; we need their policy
   (static egress may need a paid Render feature or a proxy -> owner decision, cost).
7. **Agency account funding:** how our agency balance with Charter724 is funded and reconciled (statement API?), and who bears the FX risk.
8. **Commercial contract and licences** for selling tickets in Iraq/Iran, and the refund/cancellation terms we must show customers.

## SnappTrip (flights; hotels later)
Sandbox flight search verified (R5.3.2, `r532-preview/sandbox-search.cjs`). Missing: booking API documentation (reserve, issue, cancel, refund, lookup),
production credentials, contract, hotel API (availability, rate rules, voucher issue/cancel), callback details, test data for refunds.

## VPN (CP7)
No licensed provider yet. Needed: provider API (create subscription, deliver config/credentials, renew, revoke), legal permission for the target
markets, pricing in IQD and IRT, refund policy. Sales stay disabled (`salesEnabled: false`, enforced server-side).

## Payments (wallet top-up)
Wallet top-up is sandbox only. A licensed payment partner (Iraq: e.g. a Central-Bank-licensed gateway; Iran: Toman/IRT gateway) with signed webhooks
is required before real money. No real-money code path is enabled.
