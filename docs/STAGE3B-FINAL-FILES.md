# Stage 3B final polish - files (6.0.0-wallet3b-final)
Modified: js/ui.js, js/wallet-me.js, js/wallet-me-core.js, server/wallet/ui/admin.js, server/wallet/ui/admin-wallets.js, tools/run-all-tests.js, tools/playwright-local-chrome.js,
tests/test_local_chrome_config.js, package.json, CHANGELOG.md, docs/test-logs/*.
New: tests/test_stage3b_polish.js (19 mocked checks), docs/STAGE3B-FINAL-FILES.md, docs/STAGE3B-FINAL-UPDATE-AR.md.
NOT touched: migrations, server/ledger/*, server/customers/*, server/db/*, wallet API, translations.
Database: no change, no migration, no rollback needed. Timestamps stay UTC in PostgreSQL; only the display zone changed.
