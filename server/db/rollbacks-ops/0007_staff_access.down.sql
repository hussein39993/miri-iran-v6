-- Rollback of 0007 (sandbox only). vpn_packages is kept: it may predate 0007 (ad hoc candidate migration).
DROP TABLE IF EXISTS {{schema}}.staff_sessions;
DROP TABLE IF EXISTS {{schema}}.staff_users;
DROP TABLE IF EXISTS {{schema}}.ops_settings;
DELETE FROM {{schema}}.schema_migrations WHERE version = 7;
