# External blockers only (R7.0, 2026-12-21)

All internal functions are built and tested. What remains depends on third parties or on the owner's approval:

| # | Blocker | Owner of the blocker | What unlocks it | Detail |
|---|---|---|---|---|
| 1 | Snapp Trip flight sandbox agency account + balance | Snapp Trip | account + key in Render | docs/SNAPPTRIP-API-REQUEST.md F1-F9 |
| 2 | Snapp Trip production contract + credentials | Snapp Trip + owner | signed contract, owner GO | F10 |
| 3 | Snapp Trip hotel API (Swagger + sandbox host) | Snapp Trip | documentation | H1-H5 |
| 4 | Snapp Taxi partner API | Snapp | API access | T1-T2 |
| 5 | Licensed payment gateway (wallet top-up by card) | gateway company + owner | contract, keys, callback signing | adapter on `server/payments/gateway-port.js` |
| 6 | Telecom top-up supplier (MCI, Irancell, RighTel, Asiacell, Zain, Korek) | supplier | API + contract | adapter on `server/telecom/provider.js` |
| 7 | Licensed VPN provider + legal permission for the markets | provider + owner | contract | adapter on `server/vpn/provider.js` |
| 8 | Real e-mail sending (verification, password reset) for public customer sign-up | mail provider + owner | SMTP/API key, sender domain (SPF/DKIM) | `MAIL_MODE` today `sandbox` |
| 9 | Map tiles, geocoding and routing with a production licence | map provider | key (server side) | `r532-preview/public/js/map.js` uses OSM demo services |
| 10 | Owner approval of the production scope (opening customer/staff sign-up and the admin write actions on the main site) | owner | explicit approval | docs/GO-NO-GO-R7.0.md |

No item above needs new code structure: each one plugs into an existing port, setting or migration-free switch.
