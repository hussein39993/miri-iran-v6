-- R7.1 (owner request 2026-12-22). ADDITIVE ONLY: no existing row, column or table is removed or changed in meaning.
-- 1) VPN plans managed by the owner (sold manually over WhatsApp: no wallet debit, no automatic subscription).
--    The old month-based table vpn_packages and every vpn_orders row stay untouched (history).
CREATE SEQUENCE {{schema}}.vpn_plan_no_seq START 1;
CREATE TABLE {{schema}}.vpn_plans (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_no         text NOT NULL UNIQUE DEFAULT ('VP-' || lpad(nextval('{{schema}}.vpn_plan_no_seq')::text, 4, '0')) CHECK (plan_no ~ '^VP-[0-9]{4,6}$'),
  name_ar         text NOT NULL CHECK (char_length(name_ar) BETWEEN 2 AND 80),
  name_fa         text NOT NULL CHECK (char_length(name_fa) BETWEEN 2 AND 80),
  name_en         text NOT NULL CHECK (char_length(name_en) BETWEEN 2 AND 80),
  data_gb         integer NOT NULL CHECK (data_gb BETWEEN 1 AND 100000),
  months          integer NOT NULL CHECK (months BETWEEN 1 AND 36),
  price_iqd       bigint NOT NULL CHECK (price_iqd BETWEEN 1 AND 1000000000),
  price_toman     bigint NOT NULL CHECK (price_toman BETWEEN 1 AND 1000000000),
  description_ar  text CHECK (description_ar IS NULL OR char_length(description_ar) <= 400),
  description_fa  text CHECK (description_fa IS NULL OR char_length(description_fa) <= 400),
  description_en  text CHECK (description_en IS NULL OR char_length(description_en) <= 400),
  active          boolean NOT NULL DEFAULT false,
  sort_order      integer NOT NULL DEFAULT 100 CHECK (sort_order BETWEEN 0 AND 9999),
  archived_at     timestamptz,
  updated_by      text NOT NULL CHECK (char_length(updated_by) BETWEEN 1 AND 80),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (archived_at IS NULL OR active = false)
);
CREATE INDEX vpn_plans_list_idx ON {{schema}}.vpn_plans (archived_at, active, sort_order, plan_no);
-- every "order on WhatsApp" press (no money, no personal data: language and an optional signed-in customer only)
CREATE TABLE {{schema}}.vpn_inquiries (
  id           bigserial PRIMARY KEY,
  plan_id      uuid NOT NULL REFERENCES {{schema}}.vpn_plans (id),
  customer_id  uuid REFERENCES {{schema}}.customers (id),
  lang         text NOT NULL CHECK (lang IN ('ar', 'fa', 'en')),
  ip_hash      text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX vpn_inquiries_plan_idx ON {{schema}}.vpn_inquiries (plan_id, created_at DESC);
-- 2) owner settings: WhatsApp number for manual orders (international format), kept with history like the commission policy
ALTER TABLE {{schema}}.platform_settings DROP CONSTRAINT platform_settings_key_check;
ALTER TABLE {{schema}}.platform_settings ADD CONSTRAINT platform_settings_key_check CHECK (key IN ('booking_fee_policy', 'contact_whatsapp'));
-- 3) hotel details for search and display (all optional; existing rows keep working)
ALTER TABLE {{schema}}.hotels ADD COLUMN country text CHECK (country IS NULL OR country IN ('IR', 'IQ'));
ALTER TABLE {{schema}}.hotels ADD COLUMN latitude numeric(9,6) CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90);
ALTER TABLE {{schema}}.hotels ADD COLUMN longitude numeric(9,6) CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180);
ALTER TABLE {{schema}}.hotels ADD COLUMN image_urls text[] NOT NULL DEFAULT '{}' CHECK (cardinality(image_urls) <= 6);
ALTER TABLE {{schema}}.hotels ADD COLUMN description_ar text CHECK (description_ar IS NULL OR char_length(description_ar) <= 800);
ALTER TABLE {{schema}}.hotels ADD COLUMN description_fa text CHECK (description_fa IS NULL OR char_length(description_fa) <= 800);
ALTER TABLE {{schema}}.hotels ADD COLUMN description_en text CHECK (description_en IS NULL OR char_length(description_en) <= 800);
UPDATE {{schema}}.hotels SET country = CASE WHEN city IN ('karbala', 'najaf', 'baghdad') THEN 'IQ' WHEN city = 'other' THEN NULL ELSE 'IR' END;
ALTER TABLE {{schema}}.hotel_requests ADD COLUMN rooms integer NOT NULL DEFAULT 1 CHECK (rooms BETWEEN 1 AND 5);
-- 4) event e-mails (booking confirmed/cancelled, wallet credited, refund, admin alerts): one row per e-mail written to mail_outbox,
--    so an event is never mailed twice. The 'start' row marks when event mail began: older events are never mailed.
CREATE TABLE {{schema}}.event_mail_log (
  source      text NOT NULL CHECK (source IN ('start', 'wallet_tx', 'booking_event', 'hotel_request', 'taxi_request')),
  ref         text NOT NULL CHECK (char_length(ref) BETWEEN 1 AND 100),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, ref)
);
