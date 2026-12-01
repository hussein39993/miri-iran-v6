-- ROLLBACK of 0005 (sandbox only). Deletes ALL booking data. Run through: node tools/rollback-bookings-3c.js --yes-delete-booking-data
-- Not a migration: this folder is never read by the migration runner. Wallets, balances, ledger and accounts are untouched.
DROP TABLE IF EXISTS {{schema}}.provider_inbox;
DROP TABLE IF EXISTS {{schema}}.booking_refunds;
DROP FUNCTION IF EXISTS {{schema}}.booking_refunds_check();
DROP TABLE IF EXISTS {{schema}}.booking_events;
DROP FUNCTION IF EXISTS {{schema}}.booking_events_immutable();
DROP TABLE IF EXISTS {{schema}}.flight_bookings;
DROP FUNCTION IF EXISTS {{schema}}.booking_status_guard();
DROP TABLE IF EXISTS {{schema}}.booking_allowed_transitions;
DELETE FROM {{schema}}.schema_migrations WHERE version = 5;
