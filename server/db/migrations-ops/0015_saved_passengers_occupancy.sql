-- R7.2 (owner request 2026-12-22). ADDITIVE ONLY: no existing row, column or table is removed or changed in meaning.
-- 1) Saved passengers ("my travellers"): kept only after the customer ticks an explicit consent. Every personal field is in data_enc
--    (AES-256-GCM with BOOKING_PII_KEY, the row id bound as additional data), so the database holds no readable passport data.
--    No passport image is ever stored. Deleting a saved passenger removes this row only: bookings keep their own passenger copies.
CREATE TABLE {{schema}}.saved_passengers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id  uuid NOT NULL REFERENCES {{schema}}.customers (id),
  data_enc     text NOT NULL CHECK (char_length(data_enc) BETWEEN 20 AND 4000),
  label_hint   text CHECK (label_hint IS NULL OR label_hint ~ '^[A-Z][A-Z .''-]{0,20}$'),
  consent_at   timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX saved_passengers_customer_idx ON {{schema}}.saved_passengers (customer_id, created_at);
-- 2) Hotel requests: who sleeps in which room (adults and the age of each child, per room). NULL for older requests (guests + rooms stay).
ALTER TABLE {{schema}}.hotel_requests ADD COLUMN occupancy jsonb CHECK (occupancy IS NULL OR (jsonb_typeof(occupancy) = 'array' AND jsonb_array_length(occupancy) BETWEEN 1 AND 5));
