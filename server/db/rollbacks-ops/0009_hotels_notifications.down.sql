-- Rollback of 0009 (sandbox only).
DROP TABLE IF EXISTS {{schema}}.customer_notifications;
DROP TABLE IF EXISTS {{schema}}.hotel_requests;
DROP TABLE IF EXISTS {{schema}}.hotel_rooms;
DROP TABLE IF EXISTS {{schema}}.hotels;
DELETE FROM {{schema}}.schema_migrations WHERE version = 9;
