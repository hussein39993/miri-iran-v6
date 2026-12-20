-- R6.4 CP7-VPN orders (SANDBOX). Paid from the customer wallet (toman): reserve -> provider -> capture, or release on a definite failure.
-- One row per (customer, Idempotency-Key): a repeated request never charges twice. Delivery data is stored encrypted (AES-256-GCM).
CREATE TABLE {{schema}}.vpn_orders (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_no          text NOT NULL UNIQUE CHECK (order_no ~ '^VPN-[A-Z0-9]{8}$'),
  customer_id       uuid NOT NULL REFERENCES {{schema}}.customers (id),
  wallet_id         uuid NOT NULL REFERENCES {{schema}}.wallets (id),
  months            integer NOT NULL CHECK (months IN (1, 3, 6, 12)),
  price_toman       bigint NOT NULL CHECK (price_toman > 0),
  price_iqd         bigint CHECK (price_iqd IS NULL OR price_iqd > 0),
  mode              text NOT NULL CHECK (mode IN ('sandbox')),
  status            text NOT NULL CHECK (status IN ('funds_held', 'provisioning', 'provision_unknown', 'delivered', 'failed', 'refunded')),
  idempotency_key   text NOT NULL,
  request_hash      text NOT NULL,
  provider          text NOT NULL,
  provider_request_key text NOT NULL UNIQUE,
  provider_ref      text,
  reservation_id    uuid,
  capture_tx_id     uuid,
  refund_tx_id      uuid,
  delivery_enc      text,
  expires_at        timestamptz,
  delivered_at      timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, idempotency_key),
  CHECK (status <> 'delivered' OR (capture_tx_id IS NOT NULL AND delivery_enc IS NOT NULL)),
  CHECK (status <> 'refunded' OR refund_tx_id IS NOT NULL)
);
CREATE UNIQUE INDEX vpn_orders_provider_ref_uq ON {{schema}}.vpn_orders (provider, provider_ref) WHERE provider_ref IS NOT NULL;
CREATE INDEX vpn_orders_customer_idx ON {{schema}}.vpn_orders (customer_id, created_at DESC);
CREATE TABLE {{schema}}.vpn_order_events (
  id          bigserial PRIMARY KEY,
  order_id    uuid NOT NULL REFERENCES {{schema}}.vpn_orders (id),
  kind        text NOT NULL,
  from_status text,
  to_status   text,
  actor       text NOT NULL,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION {{schema}}.vpn_order_events_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'vpn_order_events is append-only'; END $$;
CREATE TRIGGER vpn_order_events_no_update BEFORE UPDATE OR DELETE ON {{schema}}.vpn_order_events FOR EACH ROW EXECUTE FUNCTION {{schema}}.vpn_order_events_immutable();
CREATE TRIGGER vpn_order_events_no_truncate BEFORE TRUNCATE ON {{schema}}.vpn_order_events FOR EACH STATEMENT EXECUTE FUNCTION {{schema}}.vpn_order_events_immutable();
