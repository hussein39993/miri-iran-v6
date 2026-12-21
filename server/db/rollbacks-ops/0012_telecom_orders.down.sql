-- Rollback of 0012 (sandbox only). Refuses while orders exist.
DO $$ BEGIN IF EXISTS (SELECT 1 FROM {{schema}}.telecom_orders) THEN RAISE EXCEPTION 'telecom orders exist; resolve them before rolling back 0012'; END IF; END $$;
DROP TABLE IF EXISTS {{schema}}.telecom_order_events;
DROP TABLE IF EXISTS {{schema}}.telecom_orders;
DROP TABLE IF EXISTS {{schema}}.telecom_products;
