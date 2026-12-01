-- Stage 3C milestone 1 (SANDBOX): flight bookings, append-only booking events, refunds with a concurrency-safe cap, provider inbox.
-- Separate migration track (server/db/migrations-3c): it needs migrations 0001-0004 and is applied with `npm.cmd run db:migrate-3c`.
-- Only ADDS objects. Nothing of 0001-0004 is altered. "mode" can only be mock or assisted: a real-provider mode is refused by the database itself.

CREATE TABLE {{schema}}.flight_bookings (
  id                    uuid PRIMARY KEY,
  booking_no            text NOT NULL UNIQUE CHECK (booking_no ~ '^BK-[A-Z2-9]{8}$'),
  customer_id           uuid NOT NULL REFERENCES {{schema}}.customers (id) ON DELETE RESTRICT,
  wallet_id             uuid NOT NULL REFERENCES {{schema}}.wallets (id) ON DELETE RESTRICT,
  status                text NOT NULL CHECK (status IN ('created', 'funds_held', 'submitting', 'awaiting_operator', 'provider_unknown', 'reserved', 'ticketing', 'ticket_unknown', 'ticketed', 'cancel_requested', 'cancel_unknown', 'partially_cancelled', 'cancelled', 'failed', 'expired', 'completed')),
  mode                  text NOT NULL DEFAULT 'mock' CHECK (mode IN ('mock', 'assisted')),
  fare_toman            bigint NOT NULL CHECK (fare_toman >= 0 AND fare_toman <= 100000000000),
  platform_fee_toman    bigint NOT NULL DEFAULT 0 CHECK (platform_fee_toman >= 0),
  total_toman           bigint NOT NULL CHECK (total_toman >= 0),
  currency              text NOT NULL DEFAULT 'IRT' CHECK (currency = 'IRT'),
  price_snapshot        jsonb NOT NULL,
  fee_policy            jsonb NOT NULL DEFAULT '{}'::jsonb,
  price_confirmed_toman bigint CHECK (price_confirmed_toman IS NULL OR price_confirmed_toman >= 0),
  provider              text NOT NULL DEFAULT 'mock' CHECK (provider IN ('mock', 'assisted')),
  provider_ref          text,
  provider_request_key  text NOT NULL UNIQUE CHECK (char_length(provider_request_key) BETWEEN 8 AND 100),
  reservation_id        uuid REFERENCES {{schema}}.wallet_reservations (id) ON DELETE RESTRICT,
  capture_tx_id         uuid REFERENCES {{schema}}.wallet_transactions (id) ON DELETE RESTRICT,
  hold_expires_at       timestamptz,
  submit_started_at     timestamptz,
  version               bigint NOT NULL DEFAULT 0,
  environment           text NOT NULL DEFAULT 'sandbox' CHECK (environment = 'sandbox'),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_total_is_sum CHECK (total_toman = fare_toman + platform_fee_toman),
  CONSTRAINT booking_held_needs_reservation CHECK (status IN ('created', 'failed', 'expired', 'cancelled') OR reservation_id IS NOT NULL),
  CONSTRAINT booking_ticketed_needs_capture CHECK (status NOT IN ('ticketed', 'completed') OR capture_tx_id IS NOT NULL)
);
CREATE UNIQUE INDEX flight_bookings_provider_ref_uq ON {{schema}}.flight_bookings (provider, provider_ref) WHERE provider_ref IS NOT NULL;
CREATE UNIQUE INDEX flight_bookings_reservation_uq ON {{schema}}.flight_bookings (reservation_id) WHERE reservation_id IS NOT NULL;
CREATE INDEX flight_bookings_customer_idx ON {{schema}}.flight_bookings (customer_id, created_at DESC);
CREATE INDEX flight_bookings_open_idx ON {{schema}}.flight_bookings (status, updated_at) WHERE status NOT IN ('failed', 'expired', 'cancelled', 'completed');

-- Which status changes are legal. The application checks the same list (server/booking/states.js; a test keeps both identical);
-- this table + trigger is the database-level backstop. Terminal states have no outgoing rows.
CREATE TABLE {{schema}}.booking_allowed_transitions (from_status text NOT NULL, to_status text NOT NULL, PRIMARY KEY (from_status, to_status));
INSERT INTO {{schema}}.booking_allowed_transitions (from_status, to_status) VALUES
  ('created', 'funds_held'), ('created', 'failed'),
  ('funds_held', 'submitting'), ('funds_held', 'awaiting_operator'), ('funds_held', 'expired'), ('funds_held', 'cancelled'), ('funds_held', 'failed'),
  ('submitting', 'reserved'), ('submitting', 'failed'), ('submitting', 'provider_unknown'),
  ('awaiting_operator', 'reserved'), ('awaiting_operator', 'failed'),
  ('provider_unknown', 'reserved'), ('provider_unknown', 'ticketed'), ('provider_unknown', 'failed'),
  ('reserved', 'ticketing'), ('reserved', 'cancel_requested'), ('reserved', 'failed'),
  ('ticketing', 'ticketed'), ('ticketing', 'ticket_unknown'), ('ticketing', 'failed'),
  ('ticket_unknown', 'ticketed'), ('ticket_unknown', 'reserved'), ('ticket_unknown', 'failed'),
  ('ticketed', 'cancel_requested'), ('ticketed', 'completed'),
  ('cancel_requested', 'cancelled'), ('cancel_requested', 'partially_cancelled'), ('cancel_requested', 'cancel_unknown'), ('cancel_requested', 'ticketed'), ('cancel_requested', 'reserved'),
  ('cancel_unknown', 'cancelled'), ('cancel_unknown', 'partially_cancelled'), ('cancel_unknown', 'ticketed'), ('cancel_unknown', 'reserved'),
  ('partially_cancelled', 'cancel_requested'), ('partially_cancelled', 'cancelled'), ('partially_cancelled', 'completed');

CREATE FUNCTION {{schema}}.booking_status_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT EXISTS (SELECT 1 FROM {{schema}}.booking_allowed_transitions WHERE from_status = OLD.status AND to_status = NEW.status) THEN
    RAISE EXCEPTION 'illegal booking status change % -> %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER flight_bookings_status_guard BEFORE UPDATE OF status ON {{schema}}.flight_bookings FOR EACH ROW EXECUTE FUNCTION {{schema}}.booking_status_guard();

CREATE TABLE {{schema}}.booking_events (
  id          bigserial PRIMARY KEY,
  booking_id  uuid NOT NULL REFERENCES {{schema}}.flight_bookings (id) ON DELETE RESTRICT,
  at          timestamptz NOT NULL DEFAULT now(),
  kind        text NOT NULL CHECK (char_length(kind) BETWEEN 2 AND 40),
  from_status text,
  to_status   text,
  actor_type  text NOT NULL CHECK (actor_type IN ('customer', 'admin', 'operator', 'system')),
  actor_id    text,
  detail      jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX booking_events_booking_idx ON {{schema}}.booking_events (booking_id, id);
CREATE FUNCTION {{schema}}.booking_events_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'booking_events is append-only';
END;
$$;
CREATE TRIGGER booking_events_no_change BEFORE UPDATE OR DELETE ON {{schema}}.booking_events FOR EACH ROW EXECUTE FUNCTION {{schema}}.booking_events_immutable();
CREATE TRIGGER booking_events_no_truncate BEFORE TRUNCATE ON {{schema}}.booking_events FOR EACH STATEMENT EXECUTE FUNCTION {{schema}}.booking_events_immutable();

CREATE TABLE {{schema}}.booking_refunds (
  id               uuid PRIMARY KEY,
  booking_id       uuid NOT NULL REFERENCES {{schema}}.flight_bookings (id) ON DELETE RESTRICT,
  sequence         integer NOT NULL CHECK (sequence >= 1),
  kind             text NOT NULL CHECK (kind IN ('cancellation', 'provider_failure', 'goodwill')),
  passenger_ids    jsonb NOT NULL DEFAULT '[]'::jsonb,
  gross_toman      bigint NOT NULL CHECK (gross_toman >= 0),
  airline_fee_toman bigint NOT NULL DEFAULT 0 CHECK (airline_fee_toman >= 0),
  platform_fee_toman bigint NOT NULL DEFAULT 0 CHECK (platform_fee_toman >= 0),
  refund_toman     bigint NOT NULL CHECK (refund_toman >= 0),
  refund_tx_id     uuid REFERENCES {{schema}}.wallet_transactions (id) ON DELETE RESTRICT,
  idempotency_key  text NOT NULL UNIQUE CHECK (char_length(idempotency_key) BETWEEN 8 AND 100),
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_refund_math CHECK (refund_toman = gross_toman - airline_fee_toman - platform_fee_toman),
  CONSTRAINT booking_refund_seq_uq UNIQUE (booking_id, sequence)
);
-- Concurrency-safe cap: at COMMIT the booking row is locked (FOR NO KEY UPDATE: it serialises checkers but does not deadlock against the foreign-key share locks of concurrent refund inserts), so two refunds of one booking are checked one after the other,
-- and the second one sees the first one's committed rows. Total refunds can never exceed the amount that was charged.
CREATE FUNCTION {{schema}}.booking_refunds_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  cap bigint; tot bigint;
BEGIN
  SELECT total_toman INTO cap FROM {{schema}}.flight_bookings WHERE id = NEW.booking_id FOR NO KEY UPDATE;
  SELECT COALESCE(sum(refund_toman), 0) INTO tot FROM {{schema}}.booking_refunds WHERE booking_id = NEW.booking_id;
  IF tot > cap THEN
    RAISE EXCEPTION 'refunds (%) exceed the charged amount (%)', tot, cap;
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER booking_refunds_cap AFTER INSERT OR UPDATE ON {{schema}}.booking_refunds DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION {{schema}}.booking_refunds_check();

-- Provider events (callbacks or polled results), stored BEFORE they are processed. One row per (provider, event_key).
CREATE TABLE {{schema}}.provider_inbox (
  id           bigserial PRIMARY KEY,
  provider     text NOT NULL CHECK (provider IN ('mock', 'assisted')),
  event_key    text NOT NULL CHECK (char_length(event_key) BETWEEN 1 AND 200),
  booking_id   uuid REFERENCES {{schema}}.flight_bookings (id) ON DELETE RESTRICT,
  signature_ok boolean NOT NULL,
  payload_hash text NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  result       text,
  CONSTRAINT provider_inbox_uq UNIQUE (provider, event_key)
);
