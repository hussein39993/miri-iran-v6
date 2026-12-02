-- ROLLBACK of 0006 (sandbox only). Deletes all passenger records of bookings. Run through: node tools/rollback-bookings-3c.js --yes-delete-booking-data
DROP TABLE IF EXISTS {{schema}}.booking_passengers;
DROP FUNCTION IF EXISTS {{schema}}.booking_passengers_guard();
DELETE FROM {{schema}}.schema_migrations WHERE version = 6;
