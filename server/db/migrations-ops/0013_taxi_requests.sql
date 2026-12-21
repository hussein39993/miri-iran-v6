-- R7.0 taxi requests (ASSISTED): the customer picks pickup/destination on the map; staff (taxi.manage) arrange the ride with a driver or,
-- later, through the Snapp Taxi API (no API access yet). No money is held or charged; the fare is paid to the driver.
CREATE TABLE {{schema}}.taxi_requests (
  id              bigserial PRIMARY KEY,
  request_no      text NOT NULL UNIQUE CHECK (request_no ~ '^TX-[A-Z2-9]{8}$'),
  customer_id     uuid NOT NULL REFERENCES {{schema}}.customers(id),
  city            text NOT NULL CHECK (city IN ('tehran', 'mashhad', 'qom', 'isfahan', 'shiraz', 'tabriz', 'karbala', 'najaf', 'baghdad', 'other')),
  pickup_lat      numeric(9,6) NOT NULL CHECK (pickup_lat BETWEEN 24 AND 40),
  pickup_lon      numeric(9,6) NOT NULL CHECK (pickup_lon BETWEEN 38 AND 64),
  pickup_label    text NOT NULL CHECK (char_length(pickup_label) BETWEEN 2 AND 200),
  dest_lat        numeric(9,6) NOT NULL CHECK (dest_lat BETWEEN 24 AND 40),
  dest_lon        numeric(9,6) NOT NULL CHECK (dest_lon BETWEEN 38 AND 64),
  dest_label      text NOT NULL CHECK (char_length(dest_label) BETWEEN 2 AND 200),
  pickup_at       timestamptz,                                                    -- NULL = as soon as possible
  passengers      integer NOT NULL CHECK (passengers BETWEEN 1 AND 8),
  vehicle         text NOT NULL CHECK (vehicle IN ('eco', 'comfort', 'van')),
  phone_enc       text NOT NULL CHECK (phone_enc LIKE 'v1:%'),
  phone_last4     text NOT NULL CHECK (phone_last4 ~ '^[0-9]{4}$'),
  distance_km     numeric(7,2) NOT NULL CHECK (distance_km >= 0),
  estimate_toman  bigint CHECK (estimate_toman IS NULL OR estimate_toman >= 0),   -- indicative only; never charged by the platform
  customer_note   text CHECK (customer_note IS NULL OR char_length(customer_note) <= 500),
  status          text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'assigned', 'completed', 'cancelled', 'declined')),
  driver_note     text CHECK (driver_note IS NULL OR char_length(driver_note) <= 500),
  handled_by      text,
  idempotency_key text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, idempotency_key)
);
CREATE INDEX taxi_requests_status ON {{schema}}.taxi_requests (status, created_at);
