-- ROLLBACK of 0004 (sandbox only). Deletes payment-intent data. Run through: node tools/rollback-wallet-3b.js --to 3 --yes-delete-wallet-data
-- Not a migration: this folder is never read by the migration runner.
DROP TABLE IF EXISTS {{schema}}.wallet_provider_events;
DROP TABLE IF EXISTS {{schema}}.wallet_payment_intents;
DELETE FROM {{schema}}.schema_migrations WHERE version = 4;
