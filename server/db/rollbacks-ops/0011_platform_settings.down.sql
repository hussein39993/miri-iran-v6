-- Rollback of 0011 (sandbox only). Bookings fall back to the BOOKING_PLATFORM_FEE_* environment policy.
DROP TABLE IF EXISTS {{schema}}.platform_settings_history;
DROP FUNCTION IF EXISTS {{schema}}.platform_settings_history_ro();
DROP TABLE IF EXISTS {{schema}}.platform_settings;
