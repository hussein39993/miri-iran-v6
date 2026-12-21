-- R7.0 telecom: mobile top-up and internet packages for Iran (MCI, Irancell, RighTel) and Iraq (Asiacell, Zain, Korek).
-- Catalogue managed by staff (telecom.manage); orders paid from the wallet with the same hold -> capture/release rules as VPN and bookings.
-- Sales stay OFF unless TELECOM_ORDERS_MODE=sandbox (mock supplier); no real top-up exists until an approved supplier is integrated.
CREATE TABLE {{schema}}.telecom_products (
  id           bigserial PRIMARY KEY,
  code         text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9][a-z0-9-]{2,47}$'),
  country      text NOT NULL CHECK (country IN ('IR', 'IQ')),
  operator     text NOT NULL CHECK (operator IN ('mci', 'irancell', 'rightel', 'asiacell', 'zain', 'korek')),
  kind         text NOT NULL CHECK (kind IN ('topup', 'data')),
  name_ar      text NOT NULL CHECK (char_length(name_ar) BETWEEN 2 AND 120),
  name_fa      text NOT NULL CHECK (char_length(name_fa) BETWEEN 2 AND 120),
  name_en      text NOT NULL CHECK (char_length(name_en) BETWEEN 2 AND 120),
  face_value   bigint CHECK (face_value IS NULL OR face_value > 0),          -- local currency amount of the top-up (IRR for IR, IQD for IQ)
  data_mb      integer CHECK (data_mb IS NULL OR data_mb > 0),
  validity_days integer CHECK (validity_days IS NULL OR validity_days BETWEEN 1 AND 365),
  price_toman  bigint CHECK (price_toman IS NULL OR price_toman BETWEEN 1 AND 100000000),   -- what the customer pays from the wallet
  price_iqd    bigint CHECK (price_iqd IS NULL OR price_iqd BETWEEN 1 AND 10000000),
  active       boolean NOT NULL DEFAULT false,
  updated_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'topup' AND face_value IS NOT NULL) OR (kind = 'data' AND data_mb IS NOT NULL AND validity_days IS NOT NULL)),
  CHECK (NOT active OR price_toman IS NOT NULL)
);
CREATE TABLE {{schema}}.telecom_orders (
  id                   bigserial PRIMARY KEY,
  order_no             text NOT NULL UNIQUE CHECK (order_no ~ '^TEL-[A-Z2-9]{8}$'),
  customer_id          uuid NOT NULL REFERENCES {{schema}}.customers(id),
  wallet_id            uuid NOT NULL REFERENCES {{schema}}.wallets(id),
  product_id           bigint NOT NULL REFERENCES {{schema}}.telecom_products(id),
  msisdn_enc           text NOT NULL CHECK (msisdn_enc LIKE 'v1:%'),          -- phone number, encrypted
  msisdn_last4         text NOT NULL CHECK (msisdn_last4 ~ '^[0-9]{4}$'),
  price_toman          bigint NOT NULL CHECK (price_toman > 0),
  mode                 text NOT NULL CHECK (mode = 'sandbox'),
  status               text NOT NULL CHECK (status IN ('funds_held', 'fulfilling', 'fulfilled', 'failed', 'fulfil_unknown', 'refunded')),
  idempotency_key      text NOT NULL,
  request_hash         text NOT NULL,
  provider             text NOT NULL,
  provider_request_key text NOT NULL UNIQUE,
  provider_ref         text,
  reservation_id       uuid,
  capture_tx_id        uuid,
  refund_tx_id         uuid,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, idempotency_key)
);
CREATE INDEX telecom_orders_status ON {{schema}}.telecom_orders (status, created_at);
CREATE TABLE {{schema}}.telecom_order_events (
  id          bigserial PRIMARY KEY,
  order_id    bigint NOT NULL REFERENCES {{schema}}.telecom_orders(id),
  kind        text NOT NULL,
  from_status text,
  to_status   text NOT NULL,
  actor       text NOT NULL,
  at          timestamptz NOT NULL DEFAULT now()
);
-- starter catalogue: inactive and without prices (staff set prices and activate)
INSERT INTO {{schema}}.telecom_products (code, country, operator, kind, name_ar, name_fa, name_en, face_value, data_mb, validity_days) VALUES
 ('ir-mci-topup-100k', 'IR', 'mci', 'topup', 'شحن همراه أول 100,000 ريال', 'شارژ همراه اول ۱۰۰٬۰۰۰ ریال', 'MCI top-up 100,000 IRR', 100000, NULL, NULL),
 ('ir-mci-topup-500k', 'IR', 'mci', 'topup', 'شحن همراه أول 500,000 ريال', 'شارژ همراه اول ۵۰۰٬۰۰۰ ریال', 'MCI top-up 500,000 IRR', 500000, NULL, NULL),
 ('ir-irancell-topup-100k', 'IR', 'irancell', 'topup', 'شحن إيرانسل 100,000 ريال', 'شارژ ایرانسل ۱۰۰٬۰۰۰ ریال', 'Irancell top-up 100,000 IRR', 100000, NULL, NULL),
 ('ir-irancell-data-10gb-30d', 'IR', 'irancell', 'data', 'إنترنت إيرانسل 10 غيغا / 30 يوماً', 'اینترنت ایرانسل ۱۰ گیگ / ۳۰ روزه', 'Irancell 10 GB / 30 days', NULL, 10240, 30),
 ('ir-rightel-topup-100k', 'IR', 'rightel', 'topup', 'شحن رايتل 100,000 ريال', 'شارژ رایتل ۱۰۰٬۰۰۰ ریال', 'RighTel top-up 100,000 IRR', 100000, NULL, NULL),
 ('iq-asiacell-topup-10k', 'IQ', 'asiacell', 'topup', 'رصيد آسياسيل 10,000 دينار', 'شارژ آسیاسل ۱۰٬۰۰۰ دینار', 'Asiacell top-up 10,000 IQD', 10000, NULL, NULL),
 ('iq-zain-topup-10k', 'IQ', 'zain', 'topup', 'رصيد زين 10,000 دينار', 'شارژ زین ۱۰٬۰۰۰ دینار', 'Zain top-up 10,000 IQD', 10000, NULL, NULL),
 ('iq-zain-data-30gb-30d', 'IQ', 'zain', 'data', 'إنترنت زين 30 غيغا / 30 يوماً', 'اینترنت زین ۳۰ گیگ / ۳۰ روزه', 'Zain 30 GB / 30 days', NULL, 30720, 30),
 ('iq-korek-topup-10k', 'IQ', 'korek', 'topup', 'رصيد كورك 10,000 دينار', 'شارژ کورک ۱۰٬۰۰۰ دینار', 'Korek top-up 10,000 IQD', 10000, NULL, NULL)
ON CONFLICT (code) DO NOTHING;
