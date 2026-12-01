# Stage 3B Part 1 — database migrations and rollback

Existing data is never deleted or changed. Migrations 0001 and 0002 are untouched (checksums verified identical to the deployed baseline:
`0001_core.sql 3a9a57e0…a00d`, `0002_audit.sql 431d7cb8…0aa2`).

| File | Adds |
|---|---|
| `0003_wallet_core.sql` | `wallets`, `wallet_reservations`, `wallet_transactions` (append-only ledger), `wallet_idempotency_keys`, 2 functions + 3 triggers, indexes, and **one empty wallet for every customer that already exists** |
| `0004_wallet_payment_intents.sql` | `wallet_payment_intents`, `wallet_provider_events` (structure for the future gateway) |

## Apply (normal way)
Deploy the new code to Render. At start-up the server runs the pending migrations automatically (`DB_AUTO_MIGRATE` is on unless set to `false`). They run in order, each in its own transaction, under an advisory lock (two servers starting together are safe). If a migration fails it is rolled back completely, the error is logged, and customer accounts stay unavailable (state `error`, retried every 20 s) until fixed — flights, hotels and taxis are not affected.
Check: `GET /api/health/db` → `"migrations": { "applied": 4, "pending": 0 }` and `GET /api/health/wallet` → `"status": "ready"`.

### Safer first deployment (recommended)
1. In the Render environment set `DB_AUTO_MIGRATE=false`, deploy.
2. From a machine with the **external** database URL: `DATABASE_URL=… DB_SCHEMA=sandbox npm run db:status` → shows 2 applied, 2 pending, 0 changed.
3. (Optional but best) run `npm run test:wallet-live` against a **separate scratch database** first.
4. `npm run db:migrate` → applies 0003 and 0004. `npm run db:status` → 4 applied, 0 pending, 0 changed. `npm run wallet:verify` → `"ok": true`.
5. Set `DB_AUTO_MIGRATE` back to `true` (or remove it) and redeploy.

## Verify checksums
`npm run db:status` prints `changed: []` when every applied file still matches the checksum recorded when it was applied. Any edit of an applied file makes the server refuse to start migrations (`MIGRATION_CHECKSUM_MISMATCH`). `tests/test_wallet_migrations.js` additionally pins all four checksums.

## Backup before migrating
Render → PostgreSQL → *Backups* (or `pg_dump "$DATABASE_URL" --schema=sandbox -Fc -f sandbox-before-3b.dump`). Migrations only add objects, but a backup costs nothing.

## Rollback
**Level 1 — soft rollback (recommended, loses nothing):** redeploy the previous code (the Stage 3A commit). The extra tables stay in the database, unused and harmless; `schema_migrations` rows 3-4 are ignored by the old code. Customers/accounts keep working; wallet endpoints disappear.

**Level 2 — remove the wallet tables (deletes all sandbox wallet data):**
1. Deploy the Stage 3A code first (otherwise the next start re-applies the migrations).
2. With the external `DATABASE_URL`:
   ```
   npm run db:rollback-wallet -- --to 3 --yes-delete-wallet-data     # removes only 0004
   npm run db:rollback-wallet -- --to 2 --yes-delete-wallet-data     # removes 0004 and 0003 (all wallets, balances, ledger rows)
   ```
   The tool is sandbox-only (schema must start with `sandbox`, `WALLET_ENV=sandbox`), works in one transaction, refuses while wallets hold money or intents are pending (add `--force` to delete sandbox test money too) and is safe to repeat. Customers, sessions and the audit log are never touched.
3. `npm run db:status` → 2 applied, 2 pending (the files are still in the repository, so a later deploy can re-apply them; the back-fill recreates the wallets, balances start from zero).
Manual alternative: run `server/db/rollbacks/0004_wallet_payment_intents.down.sql` then `0003_wallet_core.down.sql` in a SQL console after replacing `{{schema}}` with `sandbox`.

Audit rows (`audit_logs`, append-only) about wallet actions remain after a rollback by design.
