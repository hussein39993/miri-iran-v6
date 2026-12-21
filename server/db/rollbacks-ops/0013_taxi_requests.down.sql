-- Rollback of 0013 (sandbox only). Refuses while requests exist.
DO $$ BEGIN IF EXISTS (SELECT 1 FROM {{schema}}.taxi_requests) THEN RAISE EXCEPTION 'taxi requests exist'; END IF; END $$;
DROP TABLE IF EXISTS {{schema}}.taxi_requests;
