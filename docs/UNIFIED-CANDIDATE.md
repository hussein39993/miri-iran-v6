# Unified account and administration candidate

This branch is a staging-only candidate, not a commercial release. Keep the published site and its database unchanged. Do not use real customer information, payments, passenger data or VPN orders in the candidate.

Use a separate disposable PostgreSQL database and a `sandbox_<name>` schema. Set configuration through protected staging environment settings, never through repository files. Take and restore-test a private backup before any production migration.

Required staging settings: `CANDIDATE_CONFIRM_ISOLATED_DATABASE=yes`, `DATABASE_URL`, `DB_SCHEMA=sandbox_unifiedqa`, `SESSION_PEPPER`, `FRONTEND_URL` (staging HTTPS origin), `MAIL_MODE=sandbox`, `WALLET_ENV=sandbox`, `WALLET_PAYMENT_PROVIDER=sandbox`, `DB_AUTO_MIGRATE=false`, `BOOKINGS_ENABLED=false`, `ALLOW_LIVE_TRANSACTIONS=false`, `WALLET_ADMIN_MONEY_OPS=false`, `WALLET_SANDBOX_SELF_DEPOSIT=false`. Configure a distinct staging-only administrator username, password hash and session secret using the existing protected configuration mechanism. Do not reuse production secrets.

On the isolated database: install dependencies, run the existing database migrations, then `CONFIRM_SANDBOX_OPS_MIGRATION=yes node tools/migrate-ops-candidate.js`. Start with `npm run start:candidate`. Run `npm run test:unified` and the browser suite with a working Chromium executable specified in `CHROME_PATH`.

Production release requires full browser and live PostgreSQL acceptance, verified backups and security review, real provider agreements and integration, and explicit launch approval. Mock tests do not establish commercial readiness.
