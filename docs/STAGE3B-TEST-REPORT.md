# Stage 3B Part 1 — full test report

Environment: Node.js v22.23.5 (Linux sandbox), Chromium 157 for the browser test. **No PostgreSQL server, no Redis and no network were available**, so nothing below touched a real database. Raw log: `docs/STAGE3B-TEST-LOG.txt`.

## Results actually obtained

| # | Command | Passed | Failed | Exit | What it proves |
|---|---|---|---|---|---|
| 1 | `node tests/test_accounts.js` (Stage 3A, regression) | **91** | 0 | 0 | Existing accounts still work with the new registration hook present |
| 2 | `node tests/test_airport_combobox.js` (existing UI, Chromium) | **43** | 0 | 0 | Frontend untouched / still working |
| 3 | `node tests/test_wallet_ledger.js` | **131** | 0 | 0 | Ledger rules, idempotency, locking/concurrency, authorization, reservations, intents, integrity, audit, atomicity, pagination |
| 4 | `node tests/test_wallet_http.js` | **113** | 0 | 0 | Real router + handler + admin auth over HTTP: authentication, CSRF, authorization, CORS, validation, rate limit, kill switches, error hygiene, routing regression, registration hook |
| 5 | `node tests/test_wallet_migrations.js` | **55** | 0 | 0 | Applied migrations unchanged (checksums), new migrations add-only/qualified/integer money, runner behaviour, rollback scripts and tool |
| | **Total executed** | **433** | **0** | | |

### Not executed / cannot be executed here
| Item | Status | Why / consequence |
|---|---|---|
| `node tests/live/test_wallet_live.js` (50 checks) | **SKIPPED (exit 2), 0 verified** | Needs a real PostgreSQL ≥ 13 (`DATABASE_URL`). It is the only test that runs the actual SQL, the CHECK constraints, triggers, unique indexes, `FOR UPDATE` locking and the back-fill. **The migrations and `repo.js` SQL have been reviewed but never executed.** Run it on a scratch database before deploying. |
| Existing `node tests/test_accounts_live.js` (`npm run test:live`) | Not executed | Same reason |
| `npm test` | **Fails — pre-existing** | `package.json` references `tests/test.js`, `test_v5.js`, `test_server.js`, `test_charter724.js`, `test_wallet.js`, which are not in the supplied repository (nor in the Stage 3A patch). Nothing was removed by Part 1. Not run: the flight-provider, v5 logic and rates-wallet suites. `tools/check-live.js`, `tools/make-admin-hash.js`, `tools/summarize-swagger.js`, `docs/charter724-openapi.json` are missing too. |
| Real Redis rate limiter, Render deployment, GitHub Pages frontend, live flight provider, real e-mail | Not testable here | No credentials/network; the live flight configuration was neither read nor changed (no flight code touched). |
| Load / soak tests | Not done | |

## How concurrency was tested (and its limit)
The mocked tests run against `tests/helpers/fake_ledger.js`, which emulates PostgreSQL row locks held until commit (FIFO), rollback of failed transactions, unique indexes, CHECK constraints, the deferred balance/ledger trigger and async interleaving. Highlights (all passed):
* 50 parallel debits of 1,000 on a 10,000 balance → exactly 10 succeed, 40 `INSUFFICIENT_FUNDS`, balance 0.
* 20 parallel requests with one Idempotency-Key → one ledger row, all callers get the same transaction (HTTP version: 15).
* Capture-vs-release race on one reservation, 20 parallel refunds of one debit, parallel confirm/cancel of one pending deposit, parallel resolution of one intent, parallel expiry jobs → never over-settled, resolved exactly once.
* Mixed storm of 150 random operations over 3 wallets → every wallet equals the sum of its ledger, no negative bucket.
* **Negative control:** with the row lock disabled in the emulation, the unique-sequence / version guards still turn lost updates into `CONCURRENT_UPDATE` and the balance stays correct.
* Daily self-deposit cap under 12 parallel HTTP requests → exactly 5 succeed.
This proves the logic and the lock ordering; it does **not** prove PostgreSQL's behaviour. `test_wallet_live.js` repeats the same scenarios (40 parallel debits, 20 same-key, races, creation race, expiry race) on real connections.

## Known limitations found while testing
* If the audit hash chain's single advisory lock is contended, wallet writes queue behind it (acceptable in sandbox).
* `releaseExpired` is not scheduled by any cron.
* The admin API reuses the single rates-admin login; there are no per-person roles yet.
