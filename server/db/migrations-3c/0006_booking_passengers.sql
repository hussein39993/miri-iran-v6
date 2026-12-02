-- Stage 3C milestone 2 (SANDBOX): passengers of a booking. Document numbers are stored ENCRYPTED (AES-256-GCM, key only in the server environment);
-- only the last 3 characters are kept in clear text for display. Only ADDS a table; 0005 is untouched.
CREATE TABLE {{schema}}.booking_passengers (
  id              uuid PRIMARY KEY,
  booking_id      uuid NOT NULL REFERENCES {{schema}}.flight_bookings (id) ON DELETE RESTRICT,
  position        integer NOT NULL CHECK (position BETWEEN 1 AND 9),
  first_name      text NOT NULL CHECK (char_length(first_name) BETWEEN 1 AND 60),
  last_name       text NOT NULL CHECK (char_length(last_name) BETWEEN 1 AND 60),
  birth_date      date NOT NULL,
  document_enc    text NOT NULL CHECK (document_enc LIKE 'v1:%'),
  document_last3  text NOT NULL CHECK (char_length(document_last3) BETWEEN 1 AND 3),
  document_expiry date NOT NULL,
  fare_toman      bigint NOT NULL CHECK (fare_toman >= 0),
  cancelled_at    timestamptz,
  refund_id       uuid REFERENCES {{schema}}.booking_refunds (id) ON DELETE RESTRICT,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_passengers_pos_uq UNIQUE (booking_id, position),
  CONSTRAINT booking_passengers_refund_needs_cancel CHECK (refund_id IS NULL OR cancelled_at IS NOT NULL)
);
CREATE INDEX booking_passengers_booking_idx ON {{schema}}.booking_passengers (booking_id, position);
-- A passenger can be cancelled (and refunded) exactly once; the identity and fare of a passenger never change after the booking exists.
CREATE FUNCTION {{schema}}.booking_passengers_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.cancelled_at IS NOT NULL AND (NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at OR (OLD.refund_id IS NOT NULL AND NEW.refund_id IS DISTINCT FROM OLD.refund_id)) THEN
    RAISE EXCEPTION 'passenger % is already cancelled', OLD.id;
  END IF;
  IF NEW.fare_toman <> OLD.fare_toman OR NEW.document_enc <> OLD.document_enc OR NEW.booking_id <> OLD.booking_id OR NEW.position <> OLD.position THEN
    RAISE EXCEPTION 'passenger identity and fare cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER booking_passengers_no_rewrite BEFORE UPDATE ON {{schema}}.booking_passengers FOR EACH ROW EXECUTE FUNCTION {{schema}}.booking_passengers_guard();
