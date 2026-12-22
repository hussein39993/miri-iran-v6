-- Rollback of 0014. Refuses while VPN plans or inquiries exist or a WhatsApp number is saved (owner data would be lost).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM {{schema}}.vpn_plans) OR EXISTS (SELECT 1 FROM {{schema}}.vpn_inquiries) THEN RAISE EXCEPTION 'vpn plans exist'; END IF;
  IF EXISTS (SELECT 1 FROM {{schema}}.platform_settings WHERE key = 'contact_whatsapp') THEN RAISE EXCEPTION 'whatsapp setting exists'; END IF;
END $$;
DROP TABLE IF EXISTS {{schema}}.event_mail_log;
DROP TABLE IF EXISTS {{schema}}.vpn_inquiries;
DROP TABLE IF EXISTS {{schema}}.vpn_plans;
DROP SEQUENCE IF EXISTS {{schema}}.vpn_plan_no_seq;
ALTER TABLE {{schema}}.platform_settings DROP CONSTRAINT platform_settings_key_check;
ALTER TABLE {{schema}}.platform_settings ADD CONSTRAINT platform_settings_key_check CHECK (key IN ('booking_fee_policy'));
ALTER TABLE {{schema}}.hotel_requests DROP COLUMN IF EXISTS rooms;
ALTER TABLE {{schema}}.hotels DROP COLUMN IF EXISTS country, DROP COLUMN IF EXISTS latitude, DROP COLUMN IF EXISTS longitude, DROP COLUMN IF EXISTS image_urls,
  DROP COLUMN IF EXISTS description_ar, DROP COLUMN IF EXISTS description_fa, DROP COLUMN IF EXISTS description_en;
