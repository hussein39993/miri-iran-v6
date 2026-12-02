# Stage 3C milestone 1 - files and reasons (6.0.0-stage3c-m1)
New: server/booking/{states,fees,provider-port,mock-provider,submit,repo}.js; server/db/migrations-3c/0005_bookings.sql; server/db/rollbacks-3c/0005_bookings.down.sql; tools/migrate-3c.js; tools/rollback-bookings-3c.js;
tests/test_booking_domain.js; tests/helpers/booking-memory-repo.js; tests/live/test_booking_live.js; docs/STAGE3C-DESIGN-V2.md, STAGE3C-M1-TEST-REPORT.md, STAGE3C-M1-INSTALL-AR.md, STAGE3C-M1-FILES.md.
Modified: tools/playwright-local-chrome.js, tools/run-all-tests.js (argument-based preload, new suite), tests/test_local_chrome_config.js (new checks), package.json (version, scripts), CHANGELOG.md, docs/test-logs/*.
NOT touched: migrations 0001-0004 (byte-identical), server/ledger, server/customers, server/db/{pool,migrate}.js, wallet API, front-end, translations, the three Stage 3B-fix files.
