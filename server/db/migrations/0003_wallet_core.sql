-- Stage 3B Part 1 (sandbox): wallets, append-only ledger, reservations, idempotency keys.
-- Currency is Iranian Toman (IRT) ONLY. Every amount is a whole number of toman (bigint). 1 toman = 10 rial; rial is never stored.
-- This migration only ADDS objects and back-fills one empty wallet per existing customer. It never changes or deletes existing rows.
-- Never edit this file after it was applied. Rollback: see docs/STAGE3B-MIGRATIONS.md (server/db/rollbacks/0003_wallet_core.down.sql).

CREATE TABLE {{schema}}.wallets (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id        uuid NOT NULL REFERENCES {{schema}}.customers (id) ON DELETE RESTRICT,
  currency           text NOT NULL DEFAULT 'IRT' CHECK (currency = 'IRT'),
  available_balance  bigint NOT NULL DEFAULT 0 CHECK (available_balance >= 0 AND available_balance <= 10000000000000),
  reserved_balance   bigint NOT NULL DEFAULT 0 CHECK (reserved_balance >= 0 AND reserved_balance <= 10000000000000),
  pending_balance    bigint NOT NULL DEFAULT 0 CHECK (pending_balance >= 0 AND pending_balance <= 10000000000000),
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'frozen', 'closed')),
  status_reason      text CHECK (status_reason IS NULL OR char_length(status_reason) <= 300),
  status_changed_by  text,
  status_changed_at  timestamptz,
  version            bigint NOT NULL DEFAULT 0 CHECK (version >= 0),
  environment        text NOT NULL DEFAULT 'sandbox' CHECK (environment = 'sandbox'),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wallets_customer_uq UNIQUE (customer_id)
);
CREATE INDEX wallets_status_idx ON {{schema}}.wallets (status);

-- A reservation holds money for a purchase in progress. remaining = amount - captured_amount - released_amount.
CREATE TABLE {{schema}}.wallet_reservations (
  id               uuid PRIMARY KEY,
  wallet_id        uuid NOT NULL REFERENCES {{schema}}.wallets (id) ON DELETE RESTRICT,
  amount           bigint NOT NULL CHECK (amount > 0 AND amount <= 100000000000),
  captured_amount  bigint NOT NULL DEFAULT 0 CHECK (captured_amount >= 0),
  released_amount  bigint NOT NULL DEFAULT 0 CHECK (released_amount >= 0),
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'settled')),
  reference_type   text CHECK (reference_type IS NULL OR char_length(reference_type) BETWEEN 2 AND 30),
  reference_id     text CHECK (reference_id IS NULL OR char_length(reference_id) BETWEEN 1 AND 100),
  expires_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wallet_reservations_amounts CHECK (captured_amount + released_amount <= amount),
  CONSTRAINT wallet_reservations_status CHECK ((status = 'settled') = (captured_amount + released_amount = amount)),
  CONSTRAINT wallet_reservations_ref CHECK ((reference_type IS NULL) = (reference_id IS NULL))
);
-- The same business reference (for example a booking number) can never be reserved twice.
CREATE UNIQUE INDEX wallet_reservation_ref_uq ON {{schema}}.wallet_reservations (wallet_id, reference_type, reference_id) WHERE reference_id IS NOT NULL;
CREATE INDEX wallet_reservations_open_idx ON {{schema}}.wallet_reservations (wallet_id, created_at DESC) WHERE status = 'active';
CREATE INDEX wallet_reservations_expiry_idx ON {{schema}}.wallet_reservations (expires_at) WHERE status = 'active' AND expires_at IS NOT NULL;

-- The ledger. Append-only (triggers below). One row = one balance movement, with the signed effect on each bucket and the balances afterwards.
CREATE TABLE {{schema}}.wallet_transactions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id          uuid NOT NULL REFERENCES {{schema}}.wallets (id) ON DELETE RESTRICT,
  seq                bigint NOT NULL CHECK (seq > 0),
  kind               text NOT NULL CHECK (kind IN ('deposit', 'deposit_pending', 'pending_confirm', 'pending_cancel', 'debit', 'reserve', 'release', 'capture', 'refund')),
  amount             bigint NOT NULL CHECK (amount > 0 AND amount <= 100000000000),
  currency           text NOT NULL DEFAULT 'IRT' CHECK (currency = 'IRT'),
  delta_available    bigint NOT NULL,
  delta_reserved     bigint NOT NULL,
  delta_pending      bigint NOT NULL,
  available_after    bigint NOT NULL CHECK (available_after >= 0),
  reserved_after     bigint NOT NULL CHECK (reserved_after >= 0),
  pending_after      bigint NOT NULL CHECK (pending_after >= 0),
  reference_type     text CHECK (reference_type IS NULL OR char_length(reference_type) BETWEEN 2 AND 30),
  reference_id       text CHECK (reference_id IS NULL OR char_length(reference_id) BETWEEN 1 AND 100),
  reservation_id     uuid REFERENCES {{schema}}.wallet_reservations (id) ON DELETE RESTRICT,
  related_tx_id      uuid REFERENCES {{schema}}.wallet_transactions (id) ON DELETE RESTRICT,
  idempotency_scope  text NOT NULL,
  idempotency_key    text NOT NULL,
  actor_type         text NOT NULL CHECK (actor_type IN ('customer', 'admin', 'system')),
  actor_id           text,
  description        text CHECK (description IS NULL OR char_length(description) <= 200),
  provider           text CHECK (provider IS NULL OR provider IN ('sandbox', 'tomancash')),
  provider_ref       text CHECK (provider_ref IS NULL OR char_length(provider_ref) <= 100),
  environment        text NOT NULL DEFAULT 'sandbox' CHECK (environment = 'sandbox'),
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wallet_tx_seq_uq UNIQUE (wallet_id, seq),
  CONSTRAINT wallet_tx_idem_uq UNIQUE (idempotency_scope, idempotency_key),
  CONSTRAINT wallet_tx_ref CHECK ((reference_type IS NULL) = (reference_id IS NULL)),
  -- The effect of every kind on the three balance buckets is fixed; a row with any other shape cannot be stored.
  CONSTRAINT wallet_tx_shape CHECK (
    (kind = 'deposit'         AND delta_available = amount  AND delta_reserved = 0       AND delta_pending = 0) OR
    (kind = 'deposit_pending' AND delta_available = 0       AND delta_reserved = 0       AND delta_pending = amount) OR
    (kind = 'pending_confirm' AND delta_available = amount  AND delta_reserved = 0       AND delta_pending = -amount) OR
    (kind = 'pending_cancel'  AND delta_available = 0       AND delta_reserved = 0       AND delta_pending = -amount) OR
    (kind = 'debit'           AND delta_available = -amount AND delta_reserved = 0       AND delta_pending = 0) OR
    (kind = 'reserve'         AND delta_available = -amount AND delta_reserved = amount  AND delta_pending = 0) OR
    (kind = 'release'         AND delta_available = amount  AND delta_reserved = -amount AND delta_pending = 0) OR
    (kind = 'capture'         AND delta_available = 0       AND delta_reserved = -amount AND delta_pending = 0) OR
    (kind = 'refund'          AND delta_available = amount  AND delta_reserved = 0       AND delta_pending = 0)
  ),
  CONSTRAINT wallet_tx_links CHECK ((kind IN ('refund', 'pending_confirm', 'pending_cancel')) = (related_tx_id IS NOT NULL)),
  CONSTRAINT wallet_tx_reservation CHECK ((kind IN ('reserve', 'release', 'capture')) = (reservation_id IS NOT NULL))
);
-- A deposit / pending deposit / debit with the same business reference can exist only once per wallet (duplicate-charge guard).
CREATE UNIQUE INDEX wallet_tx_ref_uq ON {{schema}}.wallet_transactions (wallet_id, kind, reference_type, reference_id) WHERE reference_id IS NOT NULL AND kind IN ('deposit', 'deposit_pending', 'debit');
-- A pending deposit can be confirmed or cancelled exactly once.
CREATE UNIQUE INDEX wallet_tx_pending_resolution_uq ON {{schema}}.wallet_transactions (related_tx_id) WHERE kind IN ('pending_confirm', 'pending_cancel');
CREATE INDEX wallet_tx_related_idx ON {{schema}}.wallet_transactions (related_tx_id) WHERE related_tx_id IS NOT NULL;
CREATE INDEX wallet_tx_wallet_kind_idx ON {{schema}}.wallet_transactions (wallet_id, kind, created_at DESC);
CREATE INDEX wallet_tx_reservation_idx ON {{schema}}.wallet_transactions (reservation_id) WHERE reservation_id IS NOT NULL;

CREATE FUNCTION {{schema}}.wallet_tx_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'wallet_transactions is append-only';
END;
$$;
CREATE TRIGGER wallet_tx_no_change BEFORE UPDATE OR DELETE ON {{schema}}.wallet_transactions
  FOR EACH ROW EXECUTE FUNCTION {{schema}}.wallet_tx_immutable();
CREATE TRIGGER wallet_tx_no_truncate BEFORE TRUNCATE ON {{schema}}.wallet_transactions
  FOR EACH STATEMENT EXECUTE FUNCTION {{schema}}.wallet_tx_immutable();

-- Safety net: at COMMIT the wallet's balances must equal the balances recorded by its newest ledger row (or all be zero when there is none).
-- Nobody can change a balance without writing the matching ledger row in the same transaction.
CREATE FUNCTION {{schema}}.wallets_check_ledger() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  l record;
BEGIN
  IF NEW.version = 0 THEN
    IF NEW.available_balance <> 0 OR NEW.reserved_balance <> 0 OR NEW.pending_balance <> 0 THEN
      RAISE EXCEPTION 'wallet balances must be zero before the first ledger entry';
    END IF;
    RETURN NULL;
  END IF;
  SELECT t.available_after AS a, t.reserved_after AS r, t.pending_after AS p INTO l
    FROM {{schema}}.wallet_transactions t WHERE t.wallet_id = NEW.id AND t.seq = NEW.version;
  IF NOT FOUND OR l.a <> NEW.available_balance OR l.r <> NEW.reserved_balance OR l.p <> NEW.pending_balance THEN
    RAISE EXCEPTION 'wallet balances do not match the ledger';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER wallets_ledger_consistency AFTER INSERT OR UPDATE OF available_balance, reserved_balance, pending_balance, version ON {{schema}}.wallets
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION {{schema}}.wallets_check_ledger();

-- Idempotency: one row per (caller scope, client key). The row is created in the SAME transaction as the money movement,
-- so a second request with the same key waits for the first one and then receives the stored answer.
CREATE TABLE {{schema}}.wallet_idempotency_keys (
  id              bigserial PRIMARY KEY,
  scope           text NOT NULL CHECK (char_length(scope) BETWEEN 3 AND 120),
  idem_key        text NOT NULL CHECK (char_length(idem_key) BETWEEN 8 AND 100),
  operation       text NOT NULL CHECK (char_length(operation) BETWEEN 2 AND 40),
  request_hash    text NOT NULL CHECK (char_length(request_hash) = 64),
  transaction_id  uuid REFERENCES {{schema}}.wallet_transactions (id) ON DELETE RESTRICT,
  response        jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wallet_idem_uq UNIQUE (scope, idem_key)
);

-- One empty wallet for every customer that already exists (new customers get theirs at registration).
INSERT INTO {{schema}}.wallets (customer_id) SELECT id FROM {{schema}}.customers ON CONFLICT (customer_id) DO NOTHING;
