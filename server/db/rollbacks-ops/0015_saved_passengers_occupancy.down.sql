-- Rollback of 0015. Refuses while customers have saved passengers (their data would be lost) or a hotel request has room occupancy.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM {{schema}}.saved_passengers) THEN RAISE EXCEPTION 'saved passengers exist'; END IF;
  IF EXISTS (SELECT 1 FROM {{schema}}.hotel_requests WHERE occupancy IS NOT NULL) THEN RAISE EXCEPTION 'hotel occupancy exists'; END IF;
END $$;
ALTER TABLE {{schema}}.hotel_requests DROP COLUMN IF EXISTS occupancy;
DROP TABLE IF EXISTS {{schema}}.saved_passengers;
