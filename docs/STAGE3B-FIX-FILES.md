# Stage 3B fix - files

Modified (3 Part 1 files, each pinned by SHA-256 in tests/fixtures/stage3b-fix-manifest.json):
* server/db/pool.js - awaited per-connection setup (the node-postgres warning)
* tests/live/test_accounts_live.js - mail chosen by recipient; +1 check (no warning). 33 -> 34 checks, none removed
* tests/live/test_wallet_live.js - RESTRICT check reports the real SQLSTATE and proves nothing was deleted; +1 check, +1 warning check. 50 -> 52 checks, none removed

Modified (Part 2 files): tests/test_preservation.js (allows and pins exactly those 3 files), tools/run-all-tests.js (new suites, optional local Chrome), package.json (version, scripts), CHANGELOG.md.

New: tests/helpers/outbox.js, tests/test_fix_stage3b.js (21 mocked checks), tests/test_local_chrome_config.js (8 mocked checks), tests/fixtures/stage3b-fix-manifest.json,
tools/playwright-local-chrome.js, tools/diagnose-restrict.js, docs/STAGE3B-FIX-*.md.

NOT touched: migrations 0001-0004 (no new migration), server/ledger/*, server/customers/*, WALLET-API-CONTRACT.md, all front-end files, Arabic/Persian/English strings.
