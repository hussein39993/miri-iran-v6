# External providers: contracts, settings and test plans (R7.1)

Every connection already has a **port** (the contract), a **sandbox/simulated adapter** used by the tests, the database tables, the admin screens and the customer screens. Connecting a real supplier means one new adapter file implementing the port, its settings and its contract tests. Nothing else in the booking, wallet or admin code changes.
The admin panel card "المزوّدون" shows this list live from `server/providers/registry.js`, without secrets.

Rules shared by every adapter. The services enforce them and the tests check them:
1. **Idempotency:** every write carries our own request key (`bk:BOOKING:…`, telecom order number, taxi request number). Retrying with the same key never creates a second order or a second charge.
2. **Unknown answers:**
   - A timeout or a lost reply never releases money by guessing. The wallet hold stays.
   - A recovery job asks the supplier with `lookup` / `inquiry` / `status`.
   - Anything still unclear goes to an operator (`needs_operator` / `fulfil_unknown`).
3. **Money order:** hold (reserve) → supplier confirms → capture. A refusal releases the hold. A later refund never exceeds what was captured.
4. **Secrets:** keys live only in Render environment variables. They never reach the browser, logs, e-mails or the admin list (`tests/live/test_security_live.js`).
5. **Timeouts:** 15–40 s per call (set in each adapter). A slow supplier never blocks the server.
6. **Switches:** nothing real runs while the owner-only guard (`server/owner-release-guard.js`) refuses it. Each supplier gets its own mode switch, and the owner turns it on only after the test plan below passes.

---
## 1. Snapp Trip: flights (primary)
| | |
|---|---|
| Code | `server/providers/snapptrip-flight.js` (adapter, done), vendored client `r532-preview/vendor/flight/*` (Swagger-based), simulator `server/providers/snapptrip-sim.js` |
| Receive from Snapp Trip | sandbox agency account with test balance; sandbox base URL; API key; production contract + key; list of supported routes (domestic + Iraq↔Iran); cancellation-penalty rules; IP allow-list if any (Render outbound IPs) |
| Settings | `BOOKING_MODE=snapptrip_sandbox` (later `snapptrip`), `SNAPPTRIP_MODE`, `SNAPPTRIP_FLIGHT_ENABLED`, `SNAPPTRIP_FLIGHT_SANDBOX_BASE_URL`, `SNAPPTRIP_FLIGHT_SANDBOX_API_KEY`, `SNAPPTRIP_SANDBOX_READ_APPROVED`, `SNAPPTRIP_SANDBOX_MUTATIONS_APPROVED`; `SNAPPTRIP_TRANSPORT=simulator` today |
| Authentication | `api-key` header on every call, HTTPS only, base URL validated against the approved host |
| Calls | `search` → offers (we keep the supplier `fareSourceCode` server-side, the customer sees only our offer id); `book` (price re-check: refuses if the price rose); `issue`; `inquiry/{bookId}` (status, tickets, PNR); `cancellations/penalty` then `cancellations/submit` |
| Failure handling | `book` refused → hold released; `issue` pending/lost → `ticket_unknown`, hold kept, recovery by `inquiry`; penalty unknown → `needs_operator` |
| Reconciliation | daily: our `ticketed` bookings vs supplier inquiry; captured amount = supplier payable + our fee; refunds = supplier refund − penalty (`booking_refunds`) |
| Test plan before production | 1) simulator suites (all green today); 2) sandbox read (search) with the real key; 3) sandbox book+issue+cancel on 3 routes with 1/2/3 passengers incl. child/infant; 4) unknown-answer drills (timeout on issue, lookup recovery); 5) Neon CI on a production copy; 6) owner approval; 7) first live booking by the owner with a small fare |

## 2. Snapp Trip: hotels
| | |
|---|---|
| Code | port `server/providers/hotel-port.js` (`availability`, `book`, `confirm`, `status`, `cancel`); today hotels are **assisted** (`server/hotels/*`: requests confirmed by the team, booking document PDF, no wallet money) |
| Receive | hotel API Swagger, sandbox host + key, city/hotel id mapping, photo licence, cancellation rules, payment model (prepaid from agency balance or pay at hotel) |
| Settings | `SNAPPTRIP_HOTEL_ENABLED`, `SNAPPTRIP_HOTEL_SANDBOX_BASE_URL`, `SNAPPTRIP_HOTEL_SANDBOX_API_KEY` |
| Flow when connected | availability (dates, rooms, guests) → book (hold in wallet) → confirm (capture) → voucher from supplier data; cancel per supplier penalty → refund |
| Test plan | contract tests like `tests/test_provider_ports.js`; sandbox availability in Mashhad/Karbala/Najaf; book+cancel; reconciliation of confirmed stays; then switch the hotel page from assisted to live |

## 3. Payment gateway (wallet top-up)
| | |
|---|---|
| Code | `server/payments/gateway-port.js`: `createPayment` → redirect URL; `verifyCallback` (HMAC signature, 5-minute window, amount + reference must match, each callback accepted once); `SandboxGateway` implements it |
| Receive | licensed gateway contract (Iraq: e.g. ZainCash / FIB / Qi Card; Iran: Shaparak PSP), API docs, test merchant id + key, callback signing method and IP list, settlement report format |
| Settings | `WALLET_PAYMENT_PROVIDER` (`sandbox` today), `PAYMENT_GATEWAY_BASE_URL`, `PAYMENT_GATEWAY_MERCHANT_ID`, `PAYMENT_GATEWAY_SECRET`, `PAYMENT_CALLBACK_URL` |
| Money rules | callback credits the wallet **once** (deposit intent unique per provider reference); amount/currency mismatch → rejected and audited; unknown result → intent stays pending until `verify` |
| Reconciliation | daily settlement file vs `wallet_payment_intents` + `wallet_transactions` (provider ref); differences go to the operator list |
| Test plan | sandbox payments: success, cancel, wrong amount, replayed callback, forged signature, late callback; then 3 small real payments by the owner before customers |

## 4. Mobile top-up and data packages
| | |
|---|---|
| Code | `server/telecom/provider.js` (contract + `MockTelecomProvider`), service `server/telecom/service.js` (hold → fulfil → capture, failure → release, unknown → keep + lookup, owner refund) |
| Operators | Iraq: Asiacell, Zain Iraq, Korek. Iran: MCI (Hamrah Aval), Irancell, RighTel. Products, prices (IQD and Toman) and margins are managed in the admin card "شحن الرصيد وباقات الإنترنت" |
| Receive | supplier contract, API docs (`fulfil` with our key, `lookup` by our key), test account, wholesale prices, operator product codes |
| Settings | `TELECOM_ORDERS_MODE` (`off` / `sandbox` today), `TELECOM_PROVIDER_BASE_URL`, `TELECOM_PROVIDER_KEY` |
| Note | a real top-up usually **cannot be reversed**: refunds are only for failed/unknown orders after lookup |
| Test plan | mock suites (green); supplier sandbox: success, rejection, timeout + lookup; 1 real top-up per operator by the owner |

## 5. Snapp Taxi (or another ride provider)
| | |
|---|---|
| Code | `server/taxi/provider-port.js` (`estimate`, `requestRide`, `status`, `cancel` + `MockTaxiProvider`); today taxi is **assisted**: the request reaches the team, the fare is paid to the driver, the customer can contact the team on WhatsApp |
| Receive | partner API access, docs, test key, coverage cities, cancellation fees |
| Settings | `TAXI_PROVIDER_BASE_URL`, `TAXI_PROVIDER_KEY` |
| Test plan | contract tests; sandbox estimate/request/status/cancel; the UI never shows a driver unless the provider returns one |

## 6. Maps
| | |
|---|---|
| Code | `server/maps/provider-port.js` (`geocode`, `reverse`, `route` server-side; `StraightLineMaps` fallback = great-circle × 1.3) |
| Today | OpenStreetMap tiles in the browser (demo usage policy, no SLA); distance estimates on the server; hotel locations by coordinates |
| Receive | licensed provider (Neshan / Map.ir for Iran, Google / Mapbox), server key, usage terms |
| Settings | `MAPS_PROVIDER`, `MAPS_API_KEY` |
| Test plan | geocode the 10 main cities, routes Tehran/Mashhad/Baghdad/Najaf, timeouts fall back to the estimate |

## 7. E-mail (Resend) and WhatsApp
- Resend works today with the test sender (`onboarding@resend.dev`). It only reaches the Resend account's own inbox, and the server sends only to listed addresses. Domain steps: `docs/DOMAIN-PLAN.md`.
- VPN is sold manually over WhatsApp (number set by the owner in the admin panel). A VPN API is **not** a launch blocker.

## Order for each supplier
documentation + test key → adapter + contract tests → simulator/sandbox suites → Neon CI on a production copy → owner approval → enable its mode in Render → first small real operation by the owner.
