# Changelog

## R7.3 — 2026-12-23 — sign-up errors, passport auto capture, duplicate passengers

- **Sign-up failure, root cause:** in the test stage the server refuses e-mails that are not on the owner's list with
  `ACCOUNTS_NOT_OPEN`, before checking the form, and the page had no text for that code, so it showed the generic
  "something went wrong". Fixed on both sides:
  - server (`server/customers/handler.js`, re-pinned): register / forgot-password / resend-verification check the form
    format first (no data looked up), then the test list;
  - page (`js/account.js`): message under the field it belongs to, field turned red and focused; live checks for name,
    e-mail, phone (Arabic/Persian digits accepted) and password confirmation; password rules list and show/hide button;
    test-stage note; clear texts for test-list refusal, rate limit, network, timeout and server errors (unknown errors show
    only a short code, never server details); login, sign-up, forgot and reset, in Arabic, Persian and English.
- **Passport auto capture** (`js/passport-scanner.js`): rear camera after the person's permission, guide frame, MRZ found in
  the live picture, brightness / glare / movement / sharpness / size checks with live hints, automatic shot after two good
  frames, camera stopped, straight to the R7.2.1 reader and the review; up to two automatic retries when the reading is
  incomplete; manual capture, upload, MRZ text and manual entry kept. Everything stays in the browser.
- **External passport-reader port:** `MiriPassportScanner.registerReader()` (docs/R7.3-PASSPORT-READER-PORT.md).
- **Duplicate passengers:** the same passport number + issuing country only once per booking, checked on the page (typed,
  scanned or saved traveller; booking button blocked with a clear message) and on the server (`server/booking/validate.js`,
  `passengers[i].documentNumber = duplicate`). Other bookings are not affected.
- **Translate protection:** brand name, passenger names, passport numbers and saved-traveller lines carry `translate="no"`.
- Tests: `tests/test_r73_units.js`, `tests/live/test_r73_browser_live.js` (fake camera stream from a synthetic photo:
  `tests/fixtures/passports/make_camera_stream.py`), additions to `test_accounts_open_live.js`; the R7.2 camera step accepts
  the automatic shot. Commercial bookings and payments stay disabled in production.

## R7.2.1 — passport reading fixed for real phone photos (no real bookings, no real payments)
Found by the owner on an iPhone with an Iraqi passport: all names in one field with a stray letter, issuing country empty.
Cause: real MRZs are printed in **OCR-B**, whose '<' a general OCR model reads as K or L; the surname/given-name separator and the
line alignment were lost. R7.2's tests used a different font, which hid it.
- **Geometric MRZ reading** (`js/passport-vision.js`): the two MRZ lines are found anywhere in the photo (black-hat + gradient +
  line closing + components, at 0°/90°/±18° and two scales), straightened by a homography (tilt + keystone), lighting normalised
  (shadows), split into lines; every character is placed on its fixed position (1-44) by its glyph centre (quadratic fit), so a
  dropped or doubled character no longer shifts the line. An OCR-B chevron shape test decides '<' against K/L/E/C/I.
- Several image treatments vote per position; an unreadable cell is read again alone; failing check digits are repaired only when
  exactly one combination of the OCR alternatives makes them agree; an unknown country code only when exactly one real code results.
- **Names are never merged**: when the separator cannot be read, both name fields stay empty and the person taps where the surname
  ends (a split seen on the printed page is proposed, still to be confirmed). Implausible names (LLL, very long words) are flagged.
- Printed page found from the MRZ geometry (auto crop) and compared with the MRZ: number, surname, given names, dates.
- Full-resolution photos (4032 px) and camera (up to 3840 px); HEIC through `<img>` where Safari allows.
- **Phone review**: one column, English fields left-to-right, no spell check / autocorrect, each uncertain field must be ticked or
  corrected before "use the data", required fields enforced, progress bar, passport outline drawn on the preview.
- Optional **technical scan report** (button, content shown first): measurements and codes only, no image, no letter or number from
  the passport; strict server whitelist (`POST /api/bookings/scan-report`, audit row).
- Accuracy tool `tools/ocr-accuracy.js` + realistic photo generator `tests/fixtures/passports/generate_photos.py` (SYNTHETIC only).

## R7.2 — passport reading, passengers, price details, hotel rooms, tickets (no real bookings, no real payments, public sign-up closed)
- **One country list** (`r532-preview/public/data/countries.json`, built by `tools/build-countries.js`): ISO 3166-1, 249 countries + Kosovo,
  alpha-2/alpha-3, names AR/FA/EN, ICAO MRZ codes (D, GBD…, RKS; XXA/XXB/XXC/UN… need a person). Server uses the same file (`server/geo/countries.js`).
  Local flag SVGs (flag-icons, MIT), so flags look the same on Windows, Android and iOS.
- **Searchable country picker** (`js/country-picker.js`) for nationality and passport issuing country: search in Arabic, Persian, English and
  by code, most-used countries first, no duplicates, keyboard and touch. Issuing country is suggested from the nationality only while the
  person has not chosen it and no passport reading set it; the two fields stay independent. The server checks both against the list.
- **Passport issue date removed** (owner decision): not asked, not read, not required by our server or the Snapp Trip adapter; a provider
  flag (`BOOKING_REQUIRE_PASSPORT_ISSUE_DATE=true`) brings the rule back if a real provider needs it. Old stored values are untouched; no default date.
- **Passport scanner per passenger** (`js/passport-scanner.js`, `js/passport-ocr.js`, `js/mrz.js`): rear camera / webcam (asked only on the
  button), upload (JPG/PNG/WebP; HEIC where the browser can open it; one-page PDF), MRZ text from a desktop reader or paste, retake, rotate,
  crop, automatic orientation and small tilt correction, blur/glare/darkness guidance, ICAO 9303 TD3 check digits, printed-text cross-check,
  review with confirmation, conflict choice when a value was already typed, manual entry always available. Runs on the device only
  (Tesseract.js 5 + eng model self-hosted, loaded on demand); no image is uploaded, stored, logged or sent to any AI. `hardware` adapter
  for USB/TWAIN/WIA readers is a placeholder, not connected.
- **Passenger counter** before search (adults 1-9, children, infants ≤ adults, total ≤ 9) and **Modify search** on the results page.
- **Add / remove a passenger after choosing a flight**: `POST /api/bookings/reprice` prices the same flight again for the new mix (no
  booking, no money moves); the old price is void and a changed price must be confirmed; seats running out keeps the passenger data and
  offers alternatives.
- **Price details** computed by the server: count and price per passenger type, taxes, Miri commission, total in toman, IQD equivalent with
  the rate used (only when a valid published rate exists), balance, amount due and shortfall. Rate frozen in the booking for tickets.
  Per-passenger fare shares now follow the passenger type (simulator: child 75 %, infant 10 %).
- **Saved travellers** (migration 0015 `saved_passengers`): explicit consent, AES-256-GCM encrypted, per account, no image, delete keeps
  booking history; re-checked against every trip.
- **Flight-change notices**: account holder or another person (stored encrypted); confirmation/cancellation e-mails also to that person
  (test addresses only in the test stage); templates for schedule change / delay / airline cancellation ready for provider events.
- **Hotels**: rooms with adults and each child's age (migration 0015 `hotel_requests.occupancy`), nights, capacity per room (a child under 2
  takes no bed), live recompute after changes, server-side capacity check. Test data, not real availability.
- **Tickets** (§11): AR/FA/EN × with/without price; a no-price copy has no amount in the text or the metadata; final price in toman and IQD
  frozen at booking time; one page per passenger, one passenger alone or all in one file; logo, local times, outbound/return, baggage /
  ticket numbers only as given by the provider; QR to a public status check without passenger data (`/api/tickets/verify`);
  "DEMO — NOT VALID FOR TRAVEL"; preview, download, print A4, Web Share (WhatsApp where the device allows), e-mail to the account
  (allowed test addresses only); every download / staff print / e-mail is audited.
- Tests: new `tests/test_r72_units.js` (18) and `tests/live/test_r72_browser_live.js`; synthetic passports from
  `tests/fixtures/passports/generate.py` (generated at test time, never committed).

## R7.1 — final pre-commercial readiness (no real bookings, no real payments, public sign-up closed)
- **VPN plans over WhatsApp** (migration 0014): owner adds/edits/enables/disables/deletes (never requested) or archives (requested)/restores plans
  with a unique plan number, names AR/FA/EN, GB, months, IQD and Toman prices (independent; exchange-rate suggestion never overwrites),
  description and display order; WhatsApp number setting (international format, history + audit); the customer button opens WhatsApp
  with name, number, GB, months and both prices. No wallet debit, no subscription; old vpn_packages/vpn_orders kept.
- **Test bookings for listed test accounts** (`TEST_COMMERCE=yes`, accounts test stage only, Snapp Trip SIMULATOR only):
  flights (4 airlines, connections, business, international, child/infant), hotels, top-up and taxi run end to end with sandbox money;
  anonymous visitors get "sign in", other customers a clear "test accounts only" message (old demo screens no longer pretend to work).
- **Hotels**: country, coordinates (map link), up to 6 https photos, descriptions AR/FA/EN, rooms count, price filter, customer cancel,
  booking document PDF AR/FA/EN (customer + admin).
- **Taxi**: no fake driver when the service is closed; WhatsApp contact with the team; provider port (`server/taxi/provider-port.js`).
- **E-mail**: event e-mails AR/FA/EN (wallet credited, refund, booking confirmed, booking cancelled) + admin alerts (`EVENT_MAIL=on`);
  recipient guard (test stage / Resend test sender: listed addresses only); account page tells the truth about e-mail.
- **Maps** provider port (`server/maps/provider-port.js`) with a straight-line fallback; provider list shows every supplier and what is missing.
- **Security**: oversized requests answered 413 (was a dropped connection); new security suite (CSRF, RBAC, IDOR, SQLi, stored XSS, rate limits,
  secrets/PII); npm audit 0 vulnerabilities.
- **Admin**: VPN plans card, hotel details + documents, Baghdad time in the operations card, outdated texts corrected.
- Tests: test:all 31/31; PostgreSQL 18 live 21/21 (new: test_test_commerce_live, test_security_live; extended: accounts lifecycle,
  responsive + dark-mode sweep, VPN WhatsApp browser test on phone and desktop).
- Docs: `docs/PROVIDERS-INTEGRATION.md`, `docs/RENDER-RUNBOOK.md`, `docs/DOMAIN-PLAN.md`, `docs/GO-NO-GO-R7.1.md`.

## R7.0 final stage — option C prepared (production unchanged: owner only, commerce closed)
- **Accounts modes** `ACCOUNTS_MODE=owner|test|open` in the owner-only release: test = staff/agents + listed customer e-mails only; open needs an
  own verified mail domain. Commerce denied in every mode; customer mail (links) unreadable in the panel once accounts exist.
- **Real e-mail**: Resend/Brevo delivery worker (`MAIL_DELIVERY`), Resend test sender supported without a domain; owner card "البريد الإلكتروني"
  with status and a test message (listed addresses only, 5/hour, audited).
- **Providers**: taxi port + mock adapter; admin "المزوّدون" card lists every supplier with what is missing (`docs/PROVIDERS-INTEGRATION.md`).
- **UI**: top notice now follows the page language (was Arabic-only on Persian/English pages); wallet status card fixed (403).
- **Tests**: `test_accounts_open_live` (sign-up, verification, reset, agent MFA), `test_i18n_sweep_browser_live` (26 pages x 3 languages,
  signed in/out), `test_provider_ports`; test:all 30/30, PostgreSQL 18 live 19/19 (`docs/test-logs/r7.1/RESULTS.txt`).
- Guide: `docs/OPTION-C-ACCOUNTS.md`.

## R7.0 (sandbox) — internal functions complete; only external providers remain
Built on `release/accounts-only-r69` (R6.9 owner-only production, unchanged). Branch `r7.0`. No production change, no cost, no real money.
- **Telecom** (migration 0012): top-up + internet packages for MCI, Irancell, RighTel, Asiacell, Zain, Korek; staff catalogue/prices; wallet-paid
  orders with hold -> capture/release, unknown -> recovery, owner refunds; numbers encrypted; `TELECOM_ORDERS_MODE` off|sandbox only.
- **Taxi** (migration 0013): the map flow ends in an assisted request (staff arrange the ride, fare to the driver), estimate, notifications, staff status flow.
- **Flights**: filters/sort (airline, direct, max price, time), **e-ticket PDF** in Arabic/Persian/English with or without price (pdfkit + Vazirmatn OFL,
  "test copy" mark), itinerary stored with each booking, staff cancel for the customer (reason, audited once), staff ticket print.
- **Hotels**: filters by city, stars, name; map link.
- **Admin**: telecom, taxi and profit cards; booking print/cancel; permissions `telecom.manage`, `taxi.manage`; profit report (fees kept + supplier commission).
- **Payments**: `server/payments/gateway-port.js` (contract + sandbox gateway with signed, fresh, amount-checked callbacks).
- Fixes: async page modules no longer insert into a page the user already left (caught by a new browser assertion, mutation-checked).
- Docs: GO-NO-GO-R7.0, RELEASE-R7.0-PLAN (rollout + rollback + backup secret), SNAPPTRIP-API-REQUEST, EXTERNAL-BLOCKERS, ROADMAP, RESUME.
- Tests: test:all 28/28 (owner-release tests now included), 16/16 PostgreSQL 18 live suites, Neon runs 50886206021 / 50886207154.

## R6.8 (sandbox) — flight booking screens, commissions in the admin panel, staging test switch, Render role check
Nothing deployed commercially; no real booking, payment or cost; production not changed; PR #2 not merged.
- **Customer flight booking** (`r532-preview/public/js/flights-book.js`): search -> results -> quote -> passengers -> wallet payment -> ticket number ->
  my bookings -> cancel with penalty and refund. AR/FA/EN, phone first. Uses the Snapp Trip provider path; on staging its transport is the labelled simulator.
- **Snapp Trip simulator transport** (`SNAPPTRIP_TRANSPORT=simulator`, sandbox wallet only, offers marked simulated); simulator moved to `server/providers/snapptrip-sim.js`.
- **Commissions:** owner-only setting in the admin panel (migration 0011 `platform_settings` + append-only history, audited); new bookings use it.
- **Staging test switch** (`server/candidate-guard.js`): `CANDIDATE_STAGING_TESTS=yes` allows ONLY simulated bookings and owner sandbox test funds.
- **Super Admin setup in one paste:** `node tools/provision-admin.js` (Windows) also takes the Neon staging link (production/pooler refused) and writes
  `BOOKING_PII_KEY`; 8 lines for Render "Add from .env".
- **Render role check:** `tools/staging-roles-check.js` + `.github/workflows/staging-roles.yml` (Admin, Employee, Agent with MFA, Customer, permissions,
  simulated booking + cancel; QA staff disabled afterwards). Rehearsed locally with the real startup: all PASS.
- Booking view shows the ticket number. Staging service settings set via the Render connector (non-secret only, no deploy).
- Docs: NEON-MIGRATION-PLAN (timeline to 2026-12-27, fresh comparison, stale statements removed), RENDER-STAGING, UNIFIED-CANDIDATE,
  SNAPPTRIP-INTEGRATION, ROADMAP, GO-NO-GO-R6.8.
- Tests: test:all 25/25; 14/14 PostgreSQL 18 live suites incl. new platform E2E browser test (mutation-checked); Neon run 50778475984 (14 suites, 0011).

## R6.7 (sandbox) — Snapp Trip primary provider, Charter724 excluded (owner decision 2026-12-21)
Nothing deployed commercially; no real booking, payment or cost; PR #2 not merged; no data or shared function deleted.
- **Decision applied:** `server/providers/registry.js` = one place for providers. `BOOKING_MODE` = mock | assisted | snapptrip_sandbox;
  `charter724` is refused ("excluded"); Charter724 code kept, unused. Admin "المزوّدون" card shows the decision, readiness and evidence per operation.
- **Snapp Trip flights (sandbox):** `server/providers/snapptrip-flight.js` over the vendored official-contract client: search
  (`POST /api/bookings/search`), quote from cached offers (10 min), book with price re-check (pay more than quoted -> fail + release),
  issue confirmed only by inquiry `SUCCEED`, recovery by our stored bookId (FAILED -> release), cancellation with the real penalty from
  Snapp Trip (all routes checked before any submit; partial / unknown penalty refused). Supplier codes, keys and documents never leave the server.
- **Wallet + commissions:** same hold -> capture -> refund ledger; platform fee (our commission) and Snapp Trip agency commission stored per
  booking; new "العمولات" section in admin reports.
- **Migration 0010 (ops):** allows only `snapptrip_sandbox` as a new provider value (DB still refuses real providers); encrypted
  `provider_profile_enc` per passenger (gender, nationality, national id, passport country/issue date, phone). Rollback refuses while such bookings exist.
- **Hotels:** `server/providers/hotel-port.js` (interface for Snapp Trip and future suppliers); Snapp Trip hotel adapter BLOCKED until the official
  hotel Swagger + sandbox host; assisted hotel requests unchanged.
- **Search is rate-limited as a read** (it was counted as a write).
- Tests: new `tests/test_providers.js` (test:all 24/24) and `tests/live/test_booking_snapptrip_live.js` (13 scenarios on PostgreSQL 18, mutation-checked);
  all 13 live suites pass; existing booking suites unchanged (44, 93, 36, 38 checks).
- Docs: `docs/SNAPPTRIP-INTEGRATION.md`, `docs/ROADMAP.md`, `docs/PROVIDER-REQUIREMENTS.md` (rewritten), `docs/GO-NO-GO-R6.7.md`; decision notes in README-AR and the 3C design.

## R6.6 (sandbox) — Render staging created, hotels, notifications, reports
Nothing commercial deployed; the live service `miri-iran-v6` and the production databases were not changed; PR #2 not merged.
- **Render staging (via Render connector):** new free service `miri-iran-staging` (Oregon, auto-deploy off, branch PR #2, `npm run start:candidate`,
  health `/api/health`), sandbox-only settings. Secrets are entered by the owner in the Render dashboard; until then it refuses to start (verified in its logs).
- **Staging database:** Neon branch `staging`; empty schema `sandbox_staging` migrated 1-9 for the app; data copy in schema `sandbox` gets 0009 with
  existing data unchanged (run 50758778032). Workflow `neon-staging.yml` (push to `ci/neon-staging`).
- **Super Admin with MFA on Windows:** `npm.cmd run admin:provision` writes a private file with the owner account, MFA key (TOTP) and `SESSION_PEPPER`.
- **Hotels (migration 0009, ops track):** catalogue + rooms (admin, `hotels.manage`), customer requests with Idempotency-Key, staff status flow
  new -> contacting -> confirmed_offline | declined | cancelled. **Assisted only: no money is held or charged** (no contracted hotel provider).
- **Customer notifications:** written in the same transaction as the event (hotel request received/status, VPN delivered/failed/refunded, booking resolved);
  profile page list with "mark all read" (own rows only).
- **Reports:** VPN orders by status, hotel requests by status, new customers in the last 7 days.
- **UI:** admin hotels card; customer hotel catalogue + request form on `#/s/hotel`; AR/FA/EN; checked on a 390px phone and desktop (screenshots).
- **Cutover pre-check:** Render DB and Neon production compared read-only (counts only): identical, no writes since 2026-11-30.
- Tests: test:all 23/23; 12 PostgreSQL 18 live suites incl. new `test_hotels_live`, `test_hotels_browser_live`; Neon integration rerun with hotels suites.
- Docs: `docs/GO-NO-GO-R6.6.md`, `docs/RENDER-STAGING.md` (status), `docs/NEON-MIGRATION-PLAN.md` (pre-check), raw logs `docs/test-logs/r6.6/`.

## R6.5 (sandbox) — Neon integration verified, TLS review, staging prepared
Nothing deployed; production connection unchanged; PR #2 not merged; no real sale, payment or booking enabled.
- **Neon restore documented** (run 50700265069) and **integration verified on an isolated Neon test branch** (run 50701888352, all steps success):
  TLS 1.3 + certificate/hostname verification, direct connection, verify-full backup, migrations 0005-0008 on a copy of real data with existing data
  unchanged, 10 live suites incl. browser tests. Production branch re-checked: unchanged. Workflow `.github/workflows/neon-integration.yml` (push to ci/neon-integration);
  it builds the test-branch URL from NEW_DATABASE_URL and refuses production or the pooler. `tools/neon-ci-verify.js` prints no data.
- **TLS review:** app pool already verifies certificates for Neon; the backup tool now uses verify-full + system CAs for every non-Render host (also merged to `main` as `599e996`).
- **Live-test guard** `tests/helpers/qa-db.js`: loopback test DB, or only the named Neon CI test branch (never production, never pooler).
- Finding: `npm start` (live preview) does not use the database; the Render DB expiry likely does not stop the live site (to be confirmed in Render settings).
- Docs: `docs/NEON-MIGRATION-PLAN.md` (evidence + final cutover/rollback), `docs/RENDER-STAGING.md` (free-plan staging, not created yet).

## R6.4 (sandbox) — CP7-VPN orders, booking operator resolution, backup run attempt
Pushed to GitHub (PR #2 branch). Nothing deployed; no production database touched; no real sale, payment or booking enabled.
- **Backup:** the assistant dispatched "Database backup" on GitHub Actions; it stopped safely at the secrets check (DATABASE_URL / BACKUP_PASSPHRASE not added yet). Neon and Render connectors offered to the owner.
- **CP7-VPN orders (migration 0008):** paid from the wallet: reserve -> provider -> capture, release on a definite rejection; wallet row locked first; Idempotency-Key = one order and one charge (10 parallel requests -> 1 order, 1 provider call);
  unknown provider answers keep the money reserved 30 days (expiry job cannot release it) and `recover()` resolves them by lookup; delivery data AES-256-GCM encrypted, readable only by the owning customer;
  owner-only refunds (revoke at provider first, refund once); admin order list for `vpn.manage` (no delivery data); append-only order events; full audit.
  Modes: `VPN_ORDERS_MODE=off` (default) or `sandbox` (mock provider, clearly fake configuration). No real-sales mode exists; public catalogue keeps `salesEnabled:false` and adds `testOrders`.
  Customer UI on #/s/vpn: sandbox test order button (same key on retry), "my test subscriptions", configuration view. Admin UI: VPN orders card with owner refund.
- **Booking operator resolution (decision D5):** `GET /api/admin/bookings/detail`, `POST /api/admin/bookings/resolve` for awaiting_operator / provider_unknown / ticket_unknown; written evidence required;
  `reserved` (no money, provider reference) = bookings.manage; `ticketed` (capture, ticket number) and `failed` (release) = owner only; same idempotency keys as the automatic path; state machine + DB trigger respected; admin UI detail/resolve form.
- Tests: `tests/live/test_vpn_live.js`, `test_vpn_browser_live.js`, `test_booking_operator_live.js` (Chrome step included) on PostgreSQL 18; mutation-checked (see docs/test-logs/r6.4/RESULTS.txt).

## R6.3 (sandbox) — roles, MFA, central admin panel; keep-warm retired
Nothing deployed, no production database touched, no real payment/booking/VPN sale enabled. GitHub write access still not linked: bundle/patch.
- **keep-warm.yml retired (owner-approved):** the preservation guard now requires it to stay ABSENT (157 checks, all pass; re-adding it fails).
- **Trusted proxy review:** `CF-Connecting-IP` (always set by Cloudflare, client value overwritten) now comes before `True-Client-IP` (only set when the transform is enabled).
- **Staff access (candidate):** Super Admin = the owner `WALLET_ADMIN_*` account; Admin / Employee / Agent accounts in PostgreSQL (migration 0007, `npm run db:migrate-ops`).
  Server-side permission ceilings per role; owner-only rights (staff management, money operations, exchange rates, owner session revocation) are never grantable.
  Mandatory TOTP MFA for staff (secret AES-256-GCM encrypted, replay-safe, parallel replay -> one session), optional owner MFA (`WALLET_ADMIN_TOTP_SECRET`, `npm run make:owner-totp`),
  per-account lockout (5 failures / 15 min) + per-IP throttle, DB sessions (`mi_staff` cookie, fingerprint only), automatic revocation when rights are reduced or the account is disabled,
  owner "end all my sessions" (epoch checked by every owner-only route), password change, credentials reset, full audit trail.
- **Central admin API + UI:** staff management (one-time MFA key), customers (existing service, permission-gated), bookings, reports, audit log, notifications (counts only), system health/migrations, providers, VPN prices (`vpn.manage`), security card.
  Unified sign-in shows a 6-digit code field only for usernames (Arabic/Persian digits accepted); customers unchanged.
- **Robustness:** candidate without `SESSION_PEPPER` keeps running (owner only, staff access off) instead of crashing.
- **Tests:** `test_staff_unit` (RFC 6238 vectors, ceilings, encryption) in test:all (23 suites); `tests/live/test_staff_live.js` and `test_staff_browser_live.js` (Chrome) on PostgreSQL 18. Mutation-checked.
- Docs: `docs/PROVIDER-REQUIREMENTS.md`, `docs/OWNER-MFA-AR.md`, `docs/GO-NO-GO-R6.3.md` (NO-GO for commercial deploy until backup, Neon, owner MFA and staging are done).

## R6.2 (sandbox) — security fixes, backup hardening, PostgreSQL 18 / Neon readiness
Nothing deployed, no production database touched, no real payment or booking enabled. GitHub write access was still not linked: delivered as bundle/patch.
- **Security (fixed before deployment): admin login lockout and API rate limit could be bypassed.** Render forwards a client-supplied `X-Forwarded-For` and only appends to it; the app used the FIRST entry. New `server/lib/client-ip.js`: Cloudflare `True-Client-IP` / `CF-Connecting-IP`, else the LAST entry. `tests/test_client_ip.js` reproduces the bypass on the old code (7 wrong passwords, no lockout) and passes on the new code (lockout after 5). The live `r532-preview` server has no login and no IP logic, so it was not exposed.
- **CP4-B closed:** `POST /api/admin/rates` rejects any non-boolean `confirmLargeChange` ("yes", "true", 1, null, {}, []) with 400 instead of ignoring it; existing rate rules unchanged (`tests/test_rates_confirm.js`, 11 HTTP tests through the real admin endpoint).
- **Allowlist expansion enforcement:** `tests/test_allowlist_enforcement.js` pins the admin UI allowlist and the static regex to the documented sets and requests 21 sensitive or traversal paths on the standard and candidate servers (all 404). Verified that adding one entry fails 3 tests.
- **Backup workflow hardening:** actions pinned to full commit SHAs (checkout v4.4.0, setup-node v4.4.0, upload-artifact v4.6.2), `persist-credentials: false`, passphrase >= 24 characters, stronger GnuPG key derivation (SHA-512, maximum S2K count), migration checksums compared after restore, CI logs show only the names of differing tables (no counts or balances). Separate branch `backup-workflow` (from `main`, backup files only) so that the backup can run without merging unfinished work.
- **Evidence:** all live suites pass on PostgreSQL 18.7 (production major version); PG16 dump restores into PG18; PgBouncer session pooling OK, transaction pooling fails (search_path is per connection) -> use Neon DIRECT connections (`docs/NEON-MIGRATION-PLAN.md`).
- `keep-warm.yml`: searched every branch and both repositories; never committed. Its purpose was keep-alive, which the owner does not want. Proposal only, test unchanged: `docs/KEEP-WARM-DECISION.md`.
- `test:all` now also runs suites 17-22 (unified login, admin provisioning, client IP, rates confirmation, allowlist, backup).

## R6.1 (sandbox) — integration of PR #2, booking concurrency fix, database backup
**Base:** PR #2 head `c543b5c` (unified-login candidate) on top of `main` `955e86d`. Nothing deployed; no production database touched; no real payment or booking enabled.
- **Fixed (real PostgreSQL only): parallel bookings of one customer deadlocked (40P01).** Inserting `flight_bookings` (FK -> `wallets`) took FOR KEY SHARE on the wallet row before `reserve()` asked for FOR UPDATE. The wallet row is now locked FOR UPDATE first (`server/booking/service.js`). Result: 10 parallel bookings with money for 3 -> exactly 3 succeed, 7 INSUFFICIENT_FUNDS, no overdraft (3 repeated runs).
- **Fixed: MockProvider references restarted at `MOCK-000001`** in every instance, so a restarted sandbox server (or a second instance) hit the UNIQUE index `flight_bookings_provider_ref_uq`. References are now `MOCK-<instance tag>-<seq>` (`server/booking/mock-provider.js`).
- **Tests corrected, none weakened:** the three tests that compared the reference with the literal `MOCK-000001` now require the exact reference the provider returned; M1 live test updated to the M2 migration track (0005 + 0006) and to the documented `to: 4` (= `--all`) rollback; the M2 live test tops up one test wallet that the earlier scenarios had correctly spent. These live suites had never reached these steps on real PostgreSQL before (they crashed on the deadlock).
- **Preservation guard:** the four Stage 3B files changed by PR #2 are pinned to their exact SHA-256 in `tests/fixtures/unified-candidate-manifest.json` (same method as the Stage 3B fix). Tampering with any of them still fails the guard (verified).
- **New: `tools/db-backup.js`** (pg_dump + manifest of row counts and money totals; restore into an empty disposable database and compare), `tests/test_db_backup.js`, npm scripts `db:backup`, `db:restore-verify`, `test:db-backup`, and **`.github/workflows/db-backup.yml`** (backup from GitHub's servers, verified restore, AES-256 encrypted artifact, optional restore into a new database). Guide: `docs/DB-BACKUP-AR.md`.
- Still failing, needs the owner: `.github/workflows/keep-warm.yml` from the Stage 3A ZIP was never uploaded to GitHub (the guard expects its exact SHA-256).

## 6.0.0-wallet3b2 (sandbox) — Stage 3B Part 2: customer wallet UI, administration, integration
**Scope:** front end and admin screens only. The Part 1 wallet backend, the API contract, the financial rules and migrations 0001-0004 are untouched. All money is SANDBOX test money; no real payment is possible. Nothing is deployed automatically.
- **Customer wallet ("My wallet (toman)")** under the existing "Digital wallet" navigation entry: available / reserved / pending / total balances (copied from the server, never calculated in the browser), wallet status, sandbox banner, refresh.
- **Add funds:** sandbox test deposit and deposit intent (simulated gateway payment) with live validation (Persian/Arabic digits, separators, no decimals), confirmation dialog, loading / retry / success / error states and receipt.
- **Safe browser-side idempotency:** one key per intention, sent in the JSON body; same key and same body on every automatic retry (network, timeout, 5xx, WALLET_BUSY, CONCURRENT_UPDATE, IDEMPOTENCY_IN_PROGRESS); unknown answers lock the form on the original request until it is retried or deliberately replaced; the pending request survives a page reload in the same tab; `IDEMPOTENCY_KEY_REUSED` creates a new key only after a warning; double clicks are ignored.
- **History:** pages of 25 (`before` / `nextBefore`), filters (type, direction, date range; applied to loaded rows, documented), transaction details view. **Reservations:** active financial reservations with remaining / captured / released / expiry.
- **Payment methods (future):** sandbox deposit available; Iranian bank cards (Shetab), Toman Cash and manual bank transfer shown as not connected / planned. No inputs, no data sent, no credentials.
- **Exchange-rate feature preserved and separate:** the Stage 2 rates / conversion preview (js/wallet.js, unchanged) is the second tab "Exchange rates & conversion" with an explicit note that it is independent of the toman wallet balance.
- **Administration (`/admin`):** new wallet management card — customer / wallet search, balances, wallet status, reservations table, admin ledger view (actor, reason, idempotency key, provider) with pagination, all financial operations (deposit, debit, reserve, release, capture, refund, pending deposit / confirm / cancel, deposit intent create / resolve, freeze / unfreeze / close), **mandatory reason (3-200 characters) and confirmation dialog for every operation** (danger dialogs focus "Cancel"), integrity check for one wallet and for all wallets, expired-reservation release. Read-only banner when `WALLET_ADMIN_MONEY_OPS=false`.
- **Translations:** Arabic, Persian and English for the customer wallet (222 keys) and the admin wallet card (204 keys); RTL/LTR, light/dark, mobile and desktop.
- **No white screens:** route error boundary (`UI.showCrash`), per-pane error cards, wallet script failure falls back to the old behaviour, storage blocked (private mode), `crypto.randomUUID` / `window.crypto` missing, missing translation file.
- **Bugs found by the new tests and fixed before delivery:** forms stayed disabled after a definite refusal (customer and admin); nested dialog rows rendered as "[object HTMLElement]" in the admin dialog.
- **Documented backend change (the only one):** `server/wallet/handler.js` UI allowlist gains `/admin/wallets.js` and `/admin/wallet-core.js` (the latter serves `js/wallet-me-core.js`, so amount parsing and idempotency rules have ONE source of truth). Reason: the admin page CSP is `script-src 'self'` and the page may only load files from this allowlist. No endpoint, rule or migration changed.
- **Other modified files:** index.html (3 script tags), js/app.js (error boundary), js/ui.js (`showCrash`), js/views.js (two wallet areas), wallet.css (appended), admin.html / admin.js / admin.css (wallet card hook, styles), package.json (version, scripts).
- **Tests added:** 129 UI core + static-safety, 2,939 translation checks, 141 preservation checks, 25 customer browser tests, 17 admin browser tests, 7 legacy regression browser tests. See docs/STAGE3B-PART2-TEST-REPORT.md and docs/test-logs/.
- **Not verified:** live PostgreSQL (deployment blocker, see docs/STAGE3B-PART2-KNOWN-ISSUES.md); the legacy suites of the Part 0 repo are missing from the upload.

## 6.0.0-wallet3b1 (sandbox) — Stage 3B Part 1: wallet backend, database, financial security
- Wallet per customer, created automatically at registration (savepoint-protected), back-filled for existing customers by migration 0003, and created on first access as a fallback.
- Currency: Iranian Toman (IRT) only; integer amounts; every money field is named `...Toman`; rial and fractions are refused.
- PostgreSQL: `wallets` (available / reserved / pending), append-only `wallet_transactions` ledger (fixed effect per kind, balances after each row), `wallet_reservations`, `wallet_idempotency_keys`, `wallet_payment_intents`, `wallet_provider_events` (migrations 0003, 0004; 0001/0002 untouched, checksums pinned).
- Sandbox operations: deposit, debit, reserve, release, capture, refund, pending deposit / confirm / cancel, deposit intents, freeze / unfreeze / close, reservation expiry.
- Safety: one DB transaction per operation, wallet row lock, idempotency keys (replay / reuse detection, failed requests not cached), unique business references, optimistic version check, CHECK constraints, deferred "balances = ledger" trigger, immutable ledger, hash-chained audit row per operation, integrity verification.
- APIs: `GET/POST /api/wallet/me*` (customer, Bearer) and `/api/admin/wallet*` (finance admin, same-origin cookie + CSRF header); `/api/health/wallet`. See WALLET-API-CONTRACT.md.
- Fail-closed configuration: `WALLET_ENV` must be sandbox; any payment provider other than sandbox switches the wallet off; kill switch `WALLET_LEDGER_ENABLED`; admin read-only switch `WALLET_ADMIN_MONEY_OPS`.
- Prepared for Toman Cash (provider seam, intent / webhook-inbox tables) without any credentials, calls or activation.
- Tools: `wallet:verify`, guarded `db:rollback-wallet` with rollback scripts. Tests: 299 new mocked tests; a 50-check live PostgreSQL test (not executed in this stage).
- No frontend change. Flight, hotel, taxi and mobile services untouched. Restored `.github/workflows/keep-warm.yml` from the Stage 3A patch.

## 6.0.0-wallet3a (sandbox)
- Customer accounts on PostgreSQL (schema "sandbox"): register, e-mail activation, login/logout, password recovery, profile, unique customer ID, account status (active / restricted / suspended).
- Opaque bearer sessions (only a fingerprint stored), idle + absolute expiry, revocation, rate limiting (Upstash Redis, memory fallback), hash-chained append-only audit log.
- SQL migrations with a runner (advisory lock, checksum guard). Sandbox mail adapter (no real e-mail); admin page: customers + sandbox mailbox.
- Frontend: account pages (AR/FA/EN), shared API client (timeouts, retries, de-duplication, "server is waking up" message), scripts deferred, wallet rate request is non-blocking.
- Fixed: "null" text in the rate-management page; conversion arrows shown from -> to in RTL.
- No real payments, balances or conversions. Wallet money tables arrive in Stage 3B.

## 6.0.0-step1 (backend only; real API NOT verified)
- Charter724 mapping filled from the official OpenAPI file (docs/charter724-openapi.json).
- Two-step JWT login, token lifetime from expires_Utc, one re-login on 401.
- Provider error codes mapped to readable errors (providerCode kept).
- New GET /api/airports. Flight search: one-way and round trip, cabin filter, real adult/child/infant prices, rial -> toman, stable flight ids, providerRef kept for a future booking step.
- "Today" for date checks uses Asia/Tehran.
- New tools/check-live.js (read-only check). New tests (85 in total) with documented mock responses.
- Frontend unchanged. Reservations, payments, tickets and refunds remain disabled.

## 5.0.0 (demo)
- Flights: one-way / round trip, return date validation, adults / children / infants with rules (at least 1 adult, infants <= adults, adults + children <= 9), cabin class.
- Results: sort by price, duration or departure time; non-stop filter; empty state.
- Example price factors per passenger type (child 0.75, infant 0.1, round trip x2). Demo values only, never airline fares.
- New demo service: refund request (accepts only a reference that exists in this session's demo bookings; moves no money).
- New tests: tests/test_v5.js (logic) and tests/ui_smoke.js (browser, optional, needs puppeteer). `npm test` runs the Node suites.
- Unchanged: demo-only wallet, Snapp demo provider, CSP, no innerHTML, three languages.

## Not in 5.0.0
Next.js, backend, database, real authentication, admin dashboard, hotel detail pages with images/maps, seat selection, internet packages.

## 6.0.0-wallet3b-fix1 (2026-11-30) - Stage 3B fix
- pool.js: per-connection setup is awaited (fixes the node-postgres concurrent client.query() deprecation warning).
- live accounts test: verification/reset mail is selected by recipient (the old lookup verified the wrong customer).
- live wallet test: RESTRICT check reports the real SQLSTATE and proves the customer and wallet survive; both live tests assert no DeprecationWarning.
- optional installed-Chrome switch (MIRI_LOCAL_CHROME / CHROME_PATH) without editing test files; db:diagnose-restrict tool; mocked regression tests.
- No schema change, no new migration. Everything stays sandbox.

## 6.0.0-wallet3b-final (2026-11-30) - Stage 3B final polish
- All customer and administrator timestamps are displayed in Asia/Baghdad (UTC+3) via Intl `timeZone`; PostgreSQL storage stays timestamptz/UTC. History day filters use Baghdad days.
- No stray "null" text: translation placeholders given null render empty (customer + admin), release-expired counts default to 0, admin status/updatedBy fall back to a dash.
- tools/run-all-tests.js: the preload path put into NODE_OPTIONS now uses forward slashes (Windows backslashes were eaten as escapes).
- No financial logic, migration or server data code changed.

## 6.0.0-stage3c-m1 (2026-12-01) - Stage 3C milestone 1 (SANDBOX, provider-independent)
- Runner: the Playwright/Chrome preload is passed as `node --require <file> <test>` (no NODE_OPTIONS any more); Playwright is located through NODE_PATH, the project folder and the current folder.
- New server/booking/*: state machine, integer money rules (platform fee, price-increase confirmation, airline fee, partial-passenger refund), provider port, mock provider (+assisted mode), safe submit with crash recovery and unknown outcomes, SQL repository.
- New migration track server/db/migrations-3c (0005_bookings) + rollback + tools/migrate-3c.js, tools/rollback-bookings-3c.js. Migrations 0001-0004 and their tests are untouched.
- Database: real-provider mode cannot be stored; booking status guard; append-only booking events; refund cap enforced by row lock + constraint trigger.
- Tests: tests/test_booking_domain.js (44, mocked), tests/live/test_booking_live.js (real PostgreSQL, NOT RUN by the author).
- docs/STAGE3C-DESIGN-V2.md: corrected C2 table, accounting/reconciliation design (design only).

## 6.0.0-stage3c-m2 (2026-12-02) - Stage 3C milestone 2 (SANDBOX): wallet-paid bookings
- server/booking: config, PII encryption (AES-256-GCM), validation (passport validity), SQL store, booking service (reserve -> submit -> ticket/capture, release, unknown outcomes, recovery, full/partial refunds), HTTP API (/api/bookings*, off by default).
- Booking, wallet movement and audit row share one transaction; the provider is never called inside a transaction; unknown outcomes keep the money held (hold extended in the same transaction).
- Migration 0006 (booking_passengers, encrypted document numbers, cancel-once trigger) in the 3C track; rollback tool supports 0006 and `--all`.
- Fix: platform fee was deducted from the fare in the refund math (M1 defect, unreachable in M1); concurrent cancellation race; booking whose hold expired is never submitted.
- Tests: tests/test_booking_m2.js (93, mocked); tests/live/test_booking_m2_live.js (real PostgreSQL, NOT RUN by the author).
