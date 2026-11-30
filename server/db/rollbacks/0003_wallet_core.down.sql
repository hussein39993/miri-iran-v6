-- ROLLBACK of 0003 (sandbox only). DELETES ALL WALLETS, BALANCES AND LEDGER ROWS. Customers, sessions and the audit log are not touched.
-- Run through: node tools/rollback-wallet-3b.js --to 2 --yes-delete-wallet-data   (it refuses if any wallet holds money, unless --force is added)
-- Not a migration: this folder is never read by the migration runner.
DROP TABLE IF EXISTS {{schema}}.wallet_idempotency_keys;
DROP TABLE IF EXISTS {{schema}}.wallet_transactions;
DROP TABLE IF EXISTS {{schema}}.wallet_reservations;
DROP TABLE IF EXISTS {{schema}}.wallets;
DROP FUNCTION IF EXISTS {{schema}}.wallets_check_ledger();
DROP FUNCTION IF EXISTS {{schema}}.wallet_tx_immutable();
DELETE FROM {{schema}}.schema_migrations WHERE version = 3;
