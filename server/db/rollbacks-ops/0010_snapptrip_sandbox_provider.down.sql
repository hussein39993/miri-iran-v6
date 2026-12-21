-- Rollback of 0010 (sandbox only). Refuses to run while Snapp Trip sandbox bookings exist (they would violate the narrower checks).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM {{schema}}.flight_bookings WHERE mode = 'snapptrip_sandbox' OR provider = 'snapptrip_sandbox') THEN
    RAISE EXCEPTION 'snapptrip_sandbox bookings exist; resolve them before rolling back 0010';
  END IF;
END $$;
ALTER TABLE {{schema}}.booking_passengers DROP COLUMN IF EXISTS provider_profile_enc;
ALTER TABLE {{schema}}.flight_bookings DROP CONSTRAINT IF EXISTS flight_bookings_provider_check;
ALTER TABLE {{schema}}.flight_bookings ADD CONSTRAINT flight_bookings_provider_check CHECK (provider IN ('mock', 'assisted'));
ALTER TABLE {{schema}}.flight_bookings DROP CONSTRAINT IF EXISTS flight_bookings_mode_check;
ALTER TABLE {{schema}}.flight_bookings ADD CONSTRAINT flight_bookings_mode_check CHECK (mode IN ('mock', 'assisted'));
