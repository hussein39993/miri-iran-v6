-- Stage 3B Part 1 (sandbox): structure for future payment-gateway deposits (Toman Cash). NOTHING here talks to a gateway.
-- Only the "sandbox" provider is usable; the "tomancash" value exists in the CHECK constraints so the future integration needs no table change.
-- This migration only ADDS tables. Never edit this file after it was applied. Rollback: server/db/rollbacks/0004_wallet_payment_intents.down.sql.

-- A deposit that is waiting for a payment result. It owns a "deposit_pending" ledger row; the result confirms or cancels that row.
CREATE TABLE {{schema}}.wallet_payment_intents (
  id                uuid PRIMARY KEY,
  wallet_id         uuid NOT NULL REFERENCES {{schema}}.wallets (id) ON DELETE RESTRICT,
  provider          text NOT NULL CHECK (provider IN ('sandbox', 'tomancash')),
  amount            bigint NOT NULL CHECK (amount > 0 AND amount <= 100000000000),
  currency          text NOT NULL DEFAULT 'IRT' CHECK (currency = 'IRT'),
  status            text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed', 'cancelled', 'expired')),
  provider_ref      text CHECK (provider_ref IS NULL OR char_length(provider_ref) <= 100),
  deposit_tx_id     uuid REFERENCES {{schema}}.wallet_transactions (id) ON DELETE RESTRICT,
  resolution_tx_id  uuid REFERENCES {{schema}}.wallet_transactions (id) ON DELETE RESTRICT,
  environment       text NOT NULL DEFAULT 'sandbox' CHECK (environment = 'sandbox'),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  resolved_at       timestamptz,
  CONSTRAINT wallet_intents_resolved CHECK ((status = 'pending') = (resolved_at IS NULL))
);
CREATE UNIQUE INDEX wallet_intents_provider_ref_uq ON {{schema}}.wallet_payment_intents (provider, provider_ref) WHERE provider_ref IS NOT NULL;
CREATE INDEX wallet_intents_wallet_idx ON {{schema}}.wallet_payment_intents (wallet_id, created_at DESC);
CREATE INDEX wallet_intents_pending_idx ON {{schema}}.wallet_payment_intents (created_at) WHERE status = 'pending';

-- Inbox for gateway callbacks (webhooks): the unique (provider, event_id) makes a replayed callback harmless. Written by the future gateway adapter only.
CREATE TABLE {{schema}}.wallet_provider_events (
  id              bigserial PRIMARY KEY,
  provider        text NOT NULL CHECK (provider IN ('sandbox', 'tomancash')),
  event_id        text NOT NULL CHECK (char_length(event_id) BETWEEN 1 AND 100),
  payload_sha256  text NOT NULL CHECK (char_length(payload_sha256) = 64),
  received_at     timestamptz NOT NULL DEFAULT now(),
  processed_at    timestamptz,
  outcome         text CHECK (outcome IS NULL OR char_length(outcome) <= 60),
  CONSTRAINT wallet_provider_events_uq UNIQUE (provider, event_id)
);
