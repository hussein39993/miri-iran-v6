-- R6.6 hotels (no provider yet): an admin-managed catalogue + ASSISTED booking requests. No payment and no wallet movement here:
-- staff contact the customer and confirm offline until a hotel provider (e.g. SnappTrip hotels) is contracted.
CREATE TABLE {{schema}}.hotels (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug         text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{2,59}$'),
  city         text NOT NULL CHECK (city IN ('mashhad', 'tehran', 'qom', 'isfahan', 'shiraz', 'tabriz', 'kish', 'karbala', 'najaf', 'baghdad', 'other')),
  stars        integer NOT NULL CHECK (stars BETWEEN 1 AND 5),
  name_ar      text NOT NULL CHECK (char_length(name_ar) BETWEEN 2 AND 120),
  name_fa      text NOT NULL CHECK (char_length(name_fa) BETWEEN 2 AND 120),
  name_en      text NOT NULL CHECK (char_length(name_en) BETWEEN 2 AND 120),
  address      text CHECK (address IS NULL OR char_length(address) <= 300),
  active       boolean NOT NULL DEFAULT false,
  updated_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE {{schema}}.hotel_rooms (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hotel_id     uuid NOT NULL REFERENCES {{schema}}.hotels (id) ON DELETE CASCADE,
  code         text NOT NULL CHECK (code ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  name_ar      text NOT NULL CHECK (char_length(name_ar) BETWEEN 2 AND 80),
  name_fa      text NOT NULL CHECK (char_length(name_fa) BETWEEN 2 AND 80),
  name_en      text NOT NULL CHECK (char_length(name_en) BETWEEN 2 AND 80),
  capacity     integer NOT NULL CHECK (capacity BETWEEN 1 AND 10),
  price_iqd    bigint CHECK (price_iqd IS NULL OR price_iqd BETWEEN 1 AND 1000000000),
  price_toman  bigint CHECK (price_toman IS NULL OR price_toman BETWEEN 1 AND 1000000000),
  active       boolean NOT NULL DEFAULT true,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (hotel_id, code)
);
CREATE TABLE {{schema}}.hotel_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_no      text NOT NULL UNIQUE CHECK (request_no ~ '^HR-[A-Z0-9]{8}$'),
  customer_id     uuid NOT NULL REFERENCES {{schema}}.customers (id),
  hotel_id        uuid NOT NULL REFERENCES {{schema}}.hotels (id),
  room_id         uuid NOT NULL REFERENCES {{schema}}.hotel_rooms (id),
  check_in        date NOT NULL,
  check_out       date NOT NULL,
  guests          integer NOT NULL CHECK (guests BETWEEN 1 AND 10),
  nights          integer NOT NULL CHECK (nights BETWEEN 1 AND 60),
  quoted_iqd      bigint,
  quoted_toman    bigint,
  status          text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacting', 'confirmed_offline', 'declined', 'cancelled')),
  customer_note   text CHECK (customer_note IS NULL OR char_length(customer_note) <= 500),
  staff_note      text CHECK (staff_note IS NULL OR char_length(staff_note) <= 500),
  idempotency_key text NOT NULL,
  handled_by      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, idempotency_key),
  CHECK (check_out > check_in)
);
CREATE INDEX hotel_requests_status_idx ON {{schema}}.hotel_requests (status, created_at DESC);
-- Customer notifications (in-app). Text is rendered by the client from kind + params, in the customer's language.
CREATE TABLE {{schema}}.customer_notifications (
  id           bigserial PRIMARY KEY,
  customer_id  uuid NOT NULL REFERENCES {{schema}}.customers (id),
  kind         text NOT NULL CHECK (kind ~ '^[a-z_]{3,40}$'),
  params       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  read_at      timestamptz
);
CREATE INDEX customer_notifications_customer_idx ON {{schema}}.customer_notifications (customer_id, id DESC);
