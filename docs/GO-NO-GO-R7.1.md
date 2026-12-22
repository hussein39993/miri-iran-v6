# R7.1 Go / No-Go (2026-12-22)

## Decision
- **GO** for: deploying R7.1 on the existing site in the safe test configuration:
  - owner + approved test accounts only;
  - simulated suppliers;
  - sandbox money;
  - real e-mail to listed addresses only.
- **NO-GO** for: commercial launch, meaning public sign-up, real bookings and real payments. This stays NO-GO until the external items below are done and pass their test plans.

## Software readiness (internal work, measured)
| Area | Built | Tested (evidence) | State |
|---|---|---|---|
| Accounts, unified sign-in, roles, MFA | yes | test_accounts_live, test_accounts_open_live (sign-up, verify, duplicate, reset, change password + other sessions ended, sign-out, disable/enable, role routing), test_staff_live | ready |
| Admin panel (customers, staff, permissions, rates, commissions, wallets, bookings, hotels, top-up, taxi, VPN, providers, e-mail, audit, reports, system) | yes | test_owner_admin_live, test_platform_e2e_browser_live, test_staff_browser_live | ready |
| Wallet / ledger (hold, capture, release, refund, no negative, no double charge, concurrency, audit) | yes | test_wallet_live, test_booking_m2_live, ledger unit suites | ready |
| Flights (simulated Snapp Trip: domestic/international, one-way/return, economy/business, adult/child/infant, filters, passports, re-price, PDF AR/FA/EN ± price, cancel + refund) | yes | test_booking_snapptrip_live, test_test_commerce_live, test_r70_browser_live | ready; supplier missing |
| Hotels (search filters, photos, map, rooms, request, confirm, document, cancel) | yes (assisted) | test_hotels_live, test_hotels_browser_live, test_test_commerce_live | ready; supplier missing |
| Top-up / data (6 operators, prices, orders, failure/unknown/refund) | yes | test_r70_services_live, test_test_commerce_live | ready; supplier missing |
| Taxi (map, request, status, cancel, WhatsApp contact) | yes (assisted) | test_r70_services_live, test_test_commerce_live | ready; supplier missing |
| VPN plans over WhatsApp | yes | test_vpn_browser_live (AR/FA/EN, phone + desktop), test_r71_units | **ready for manual sales** |
| Payment gateway port (signed callbacks) | yes | test_payment_gateway | ready; gateway missing |
| E-mail (Resend, templates AR/FA/EN, event mails, recipient guard) | yes | test_mail_delivery, test_accounts_open_live, test_test_commerce_live, test_r71_units | ready; domain missing |
| UI (AR/FA/EN, RTL/LTR, phone/tablet/desktop, dark mode, no broken values) | yes | test_i18n_sweep_browser_live (156 page checks + 78 phone/tablet checks + dark mode) | ready |
| Security | yes | test_security_live, test_owner_release_guard, npm audit (0) | ready |
| Backup / restore / migrations | yes | db-backup workflow, Neon migration workflow with restore-verify | ready |

**Readiness score.** Every internal requirement has a dedicated test, and every one passes: 31/31 unit and integration suites, 21/21 live PostgreSQL 18 suites, and Neon CI on a production copy.
- Internal software readiness: **100 % of the items in the table**.
- Commercial readiness: **0 of 6 external suppliers connected**. This is expected, and it is why the launch is NO-GO.

## Not tested, and why
- **Real supplier APIs** (Snapp Trip flights/hotels, payment gateway, top-up, Snapp Taxi, maps): no documentation or keys yet. Only the simulators and contracts are tested.
- **Real e-mail to outside addresses:** the Resend test sender only reaches the account owner's inbox (by Resend's rules). Needs the domain.
- **Real WhatsApp delivery:** the button and message are tested. Opening WhatsApp itself depends on the customer's phone.
- **Load and performance** on the paid plan: the site is on the Render Free plan (cold start ~30–60 s).

## External requirements remaining
1. Domain + Resend domain verification (`docs/DOMAIN-PLAN.md`).
2. Snapp Trip flights: sandbox agency account, then production contract and keys.
3. Snapp Trip hotels API.
4. Licensed payment gateway (Iraq and/or Iran).
5. Top-up supplier for Asiacell, Zain, Korek, MCI, Irancell and RighTel.
6. Snapp Taxi partner API (optional: taxi works in assisted mode).
7. Licensed maps provider (optional: estimates work).
8. Paid Render instance before customers (owner decision).
9. Owner approval at each switch.

## Rollback
See `docs/RENDER-RUNBOOK.md`. Previous good code: `9d69883`. Every feature can be turned off with one setting. Database: migration 0014 rollback script, or the encrypted backup taken just before the migration.
