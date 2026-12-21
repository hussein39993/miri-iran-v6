# R6.9 owner-only release candidate — NO-GO until acceptance
This is a separate startup command; existing preview and staging startup commands are unchanged.
The owner's requested target is the original Neon production branch and existing schema `sandbox` on the original Render service. No new database or service is required. No production changes have been made.
The router denies customer registration/login/recovery, staff login, bookings, payments, VPN sales, outbox access and all administrative mutations except owner logout. The owner panel is initially read-only. The UI can still show disabled/unavailable controls; server-side policy is authoritative. Public mock search remains non-commercial. Health reports owner-only mode.
Configuration must be inserted via Render secrets, NEVER a committed .env. Required:
- OWNER_ONLY_RELEASE=yes; DB_SCHEMA=sandbox; DATABASE_SSL=auto; FRONTEND_URL=https://miri-iran-v6.onrender.com.
- Approved direct Neon production DATABASE_URL with exactly sslmode=verify-full (not pooled).
- ALLOW_LIVE_TRANSACTIONS=false; BOOKINGS_ENABLED=false; WALLET_ADMIN_MONEY_OPS=false; WALLET_SANDBOX_SELF_DEPOSIT=false; DB_AUTO_MIGRATE=false; MAIL_LOG_LINKS=false.
- WALLET_ENV=sandbox; WALLET_PAYMENT_PROVIDER=sandbox; MAIL_MODE=sandbox; VPN_ORDERS_MODE=off.
- Distinct valid owner credential hash, WALLET_ADMIN_SECRET, WALLET_ADMIN_TOTP_SECRET, SESSION_PEPPER, BOOKING_PII_KEY; do not reuse a disclosed MFA secret.
- Render sets RENDER=true; startup rejects non-Render execution. Bookings must remain off.
- Start command npm run start:owner. Do not select this on Render until all gates are met.
Acceptance gates: run npm run test:owner-release, npm run test:unified (Chrome; zero skips), npm run test:all and live PostgreSQL tests on existing verified test copies (not production). Review public UI because some disabled controls may still appear. Verify a fresh encrypted production backup and restoration; then explicitly approve migrations 0005–0011 on the original Neon schema. Startup only checks migration fingerprints and readiness; does not run migrations. Review owner auth/replay, permissions, secure cookies, rollback to the exact previous Render commit, health. Do not deploy if any check is missing or failing. Main is unchanged; this document does not authorize a deployment.
