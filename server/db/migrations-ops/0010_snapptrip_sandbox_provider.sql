-- R6.7 (owner decision 2026-12-21): Snapp Trip is the primary provider; Charter724 is excluded from the plan.
-- Allows ONE more booking provider value, 'snapptrip_sandbox'. A real (production) provider value is still refused by the database itself.
-- Adds an encrypted provider profile per passenger (gender, nationality, national id, passport country/issue date) that Snapp Trip requires.
-- Only widens constraints and adds a nullable column: existing rows and existing values stay valid and unchanged.
ALTER TABLE {{schema}}.flight_bookings DROP CONSTRAINT IF EXISTS flight_bookings_mode_check;
ALTER TABLE {{schema}}.flight_bookings ADD CONSTRAINT flight_bookings_mode_check CHECK (mode IN ('mock', 'assisted', 'snapptrip_sandbox'));
ALTER TABLE {{schema}}.flight_bookings DROP CONSTRAINT IF EXISTS flight_bookings_provider_check;
ALTER TABLE {{schema}}.flight_bookings ADD CONSTRAINT flight_bookings_provider_check CHECK (provider IN ('mock', 'assisted', 'snapptrip_sandbox'));
ALTER TABLE {{schema}}.booking_passengers ADD COLUMN IF NOT EXISTS provider_profile_enc text CHECK (provider_profile_enc IS NULL OR provider_profile_enc LIKE 'v1:%');
