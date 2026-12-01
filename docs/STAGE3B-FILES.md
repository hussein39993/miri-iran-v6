# Stage 3B Part 1 — added and modified files
Baseline = the supplied GitHub repository (`miri-iran-v6-main`) merged with the Stage 3A patch (the patch's `.env.example` is newer and was kept; its `.github/workflows/keep-warm.yml` was missing from the repository and was restored). **No file was deleted.** 98 baseline files + 1 restored = 99 existing files; 4 modified here (+ `.env.example`); everything else byte-identical.

## Added (new)
| File | Purpose |
|---|---|
| `server/ledger/money.js` | Toman/integer rules, validators |
| `server/ledger/config.js` | `WALLET_*` configuration, fail-closed |
| `server/ledger/repo.js` | All wallet SQL |
| `server/ledger/service.js` | Financial operations, locking, idempotency, integrity |
| `server/ledger/handler.js` | Customer + admin HTTP routes |
| `server/ledger/providers/index.js` | Provider seam: sandbox adapter + disabled Toman Cash placeholder |
| `server/db/migrations/0003_wallet_core.sql` | Wallet, ledger, reservations, idempotency tables |
| `server/db/migrations/0004_wallet_payment_intents.sql` | Payment-intent + provider-event tables |
| `server/db/rollbacks/0003_wallet_core.down.sql`, `0004_wallet_payment_intents.down.sql` | Rollback scripts (not migrations) |
| `tools/rollback-wallet-3b.js` | Guarded rollback tool |
| `tools/wallet-verify.js` | Read-only integrity check |
| `tests/helpers/fake_ledger.js` | PostgreSQL emulation (locks, rollback, constraints) for tests |
| `tests/test_wallet_ledger.js` | 131 logic/concurrency/idempotency/authorization tests |
| `tests/test_wallet_http.js` | 113 HTTP/authorization/CORS/regression/registration tests |
| `tests/test_wallet_migrations.js` | 55 migration/checksum/rollback tests |
| `tests/live/test_wallet_live.js` | 50 checks against a real PostgreSQL (not executed in Part 1) |
| `WALLET-API-CONTRACT.md`, `STAGE3B-HANDOFF.md` | Contract + handoff |
| `docs/STAGE3B-MIGRATIONS.md`, `docs/STAGE3B-INSTALL-AR.md`, `docs/STAGE3B-TEST-REPORT.md`, `docs/STAGE3B-FILES.md` | Documentation |
| `.github/workflows/keep-warm.yml` | Restored from the Stage 3A patch (it was absent from the repository); unchanged |

## Modified
| File | Change |
|---|---|
| `server/app.js` | Build `2026-11-28-wallet-3b-part1`; imports the ledger; registration hook; ledger routes run before the rates handler; `ledger` returned by `createApp` |
| `server/customers/service.js` | Optional `wallets` dependency; savepoint-protected wallet creation inside `register` (no behaviour change when absent) |
| `server/customers/handler.js` | Passes `wallets` through; exposes `db` getter |
| `package.json` | Version `6.0.0-wallet3b1`; scripts `test:wallet`, `test:wallet-live`, `test:available`, `wallet:verify`, `db:rollback-wallet` (existing scripts untouched) |
| `.env.example` | Stage 3B variables appended (the newer Stage 3A version was kept as the base) |
| `CHANGELOG.md` | 6.0.0-wallet3b1 entry |

## Not touched
All flight, hotel, taxi, mobile, Charter724, recharge, rates-wallet (`server/wallet/*`), frontend (`*.html`, `js/*`, `styles.css`, `wallet.css`) and existing migrations/tests files.
