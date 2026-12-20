-- Rollback of 0008 (sandbox only). Run only when no order holds money (status funds_held / provisioning / provision_unknown).
DROP TABLE IF EXISTS {{schema}}.vpn_order_events;
DROP FUNCTION IF EXISTS {{schema}}.vpn_order_events_immutable();
DROP TABLE IF EXISTS {{schema}}.vpn_orders;
DELETE FROM {{schema}}.schema_migrations WHERE version = 8;
