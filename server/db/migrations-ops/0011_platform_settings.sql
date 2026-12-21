-- R6.8 owner-managed platform settings (first one: the booking commission / platform fee policy), with an append-only history.
-- Only the owner (Super Admin) changes them through the admin API; every change is audited. No money moves here.
CREATE TABLE {{schema}}.platform_settings (
  key         text PRIMARY KEY CHECK (key IN ('booking_fee_policy')),
  value       jsonb NOT NULL,
  updated_by  text NOT NULL CHECK (char_length(updated_by) BETWEEN 1 AND 80),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE {{schema}}.platform_settings_history (
  id          bigserial PRIMARY KEY,
  key         text NOT NULL,
  before      jsonb,
  after       jsonb NOT NULL,
  changed_by  text NOT NULL,
  changed_at  timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION {{schema}}.platform_settings_history_ro() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'platform_settings_history is append-only'; END $$;
CREATE TRIGGER platform_settings_history_ro BEFORE UPDATE OR DELETE ON {{schema}}.platform_settings_history FOR EACH ROW EXECUTE FUNCTION {{schema}}.platform_settings_history_ro();
