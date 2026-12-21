# External blockers only (R7.0 final, 2026-12-22)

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
| 8 | Own domain + verified sender for public e-mail (code ready: Resend/Brevo, owner test card, test stage works without a domain) | owner | buy domain, add Resend DNS records, set MAIL_FROM | docs/OPTION-C-ACCOUNTS.md |
| 9 | Map tiles, geocoding and routing with a production licence | map provider | key (server side) | `r532-preview/public/js/map.js` uses OSM demo services |
| 10 | Owner switch to open accounts: `ACCOUNTS_MODE=test` (now possible, after the Resend key) then `open` (after the domain) | owner | Render setting | docs/OPTION-C-ACCOUNTS.md |

No item above needs new code structure: each one plugs into an existing port, setting or migration-free switch.
