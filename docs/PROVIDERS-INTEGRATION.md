# External providers - what is ready and what each one needs

Every connection already has a **port** (the contract), a **sandbox adapter** used by the tests, the database tables, the admin screens and the
customer screens. Connecting a real supplier = one new adapter file implementing the port + its settings + its tests. The admin panel card
"المزوّدون" shows this list live (`server/providers/registry.js`, no secrets).

| Service | Port (contract) | Today | Ask the supplier for | Settings (Render) |
|---|---|---|---|---|
| Flights | `server/booking/provider-port.js`, `server/providers/snapptrip-flight.js` | Snapp Trip adapter + simulator | see `docs/SNAPPTRIP-API-REQUEST.md` | `BOOKING_MODE`, `SNAPPTRIP_*` |
| Hotels | `server/providers/hotel-port.js` | assisted (staff) | Snapp Trip hotel Swagger + sandbox host | `SNAPPTRIP_HOTEL_*` |
| Payments (wallet top-up) | `server/payments/gateway-port.js` | sandbox gateway (signed callbacks) | licensed gateway contract, API docs, test merchant id + key, callback signing | `WALLET_PAYMENT_PROVIDER`, `PAYMENT_GATEWAY_*` |
| Mobile top-up / data | `server/telecom/provider.js` | mock (no real credit) | API: fulfil + lookup by our request key, test key, wholesale prices | `TELECOM_ORDERS_MODE`, `TELECOM_PROVIDER_*` |
| Taxi | `server/taxi/provider-port.js` | assisted + mock | ride API: estimate, request, status, cancel; test key | `TAXI_PROVIDER_*` |
| VPN | `server/vpn/provider.js` | mock | reseller API: create, lookup, revoke; test key | `VPN_ORDERS_MODE`, `VPN_PROVIDER_*` |
| E-mail | `server/customers/mail-delivery.js` | Resend/Brevo ready, off | own domain verified at Resend | `MAIL_DELIVERY`, `MAIL_API_KEY`, `MAIL_FROM` |

Rules every adapter keeps (already enforced by the services and their tests): idempotent per request key; an unknown answer keeps the wallet
hold and is resolved by lookup/status; money is captured only on a confirmed result; nothing real runs while the owner-only guard forbids it.
Charter724 is excluded (owner decision).

Order for each supplier: documentation + test key -> adapter + contract tests (`tests/test_provider_ports.js` pattern) -> Neon CI on a copy
of production -> owner approval -> enable its mode in Render.
