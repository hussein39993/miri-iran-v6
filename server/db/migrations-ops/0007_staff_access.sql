-- R6.3 staff access: Admin / Employee / Agent accounts managed by the Super Admin (the WALLET_ADMIN_* owner account).
-- Passwords: scrypt. MFA: TOTP secret encrypted with AES-256-GCM (key derived from SESSION_PEPPER). Sessions: only a token fingerprint is stored.
CREATE TABLE {{schema}}.staff_users (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username           text NOT NULL UNIQUE CHECK (username ~ '^[a-z][a-z0-9_.-]{5,39}$'),
  display_name       text NOT NULL CHECK (char_length(display_name) BETWEEN 2 AND 80),
  role               text NOT NULL CHECK (role IN ('admin', 'employee', 'agent')),
  permissions        text[] NOT NULL DEFAULT '{}',
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  password_hash      text NOT NULL,
  mfa_secret_enc     text NOT NULL,
  mfa_last_counter   bigint NOT NULL DEFAULT 0,
  failed_logins      integer NOT NULL DEFAULT 0,
  locked_until       timestamptz,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE {{schema}}.staff_sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id      uuid NOT NULL REFERENCES {{schema}}.staff_users (id) ON DELETE CASCADE,
  token_hash    bytea NOT NULL UNIQUE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz,
  revoked_by    text,
  ip_hash       text
);
CREATE INDEX staff_sessions_staff_idx ON {{schema}}.staff_sessions (staff_id) WHERE revoked_at IS NULL;
-- Owner (Super Admin) security state: MFA replay counter and the global session epoch (revoke all owner sessions).
CREATE TABLE {{schema}}.ops_settings (
  key         text PRIMARY KEY CHECK (key IN ('owner_session_epoch', 'owner_mfa_last_counter')),
  value       bigint NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
-- VPN catalogue (previously created ad hoc by tools/migrate-ops-candidate.js; IF NOT EXISTS keeps both paths compatible).
CREATE TABLE IF NOT EXISTS {{schema}}.vpn_packages (months integer PRIMARY KEY CHECK(months IN (1,3,6,12)), iqd_price bigint CHECK(iqd_price BETWEEN 1 AND 1000000000), toman_price bigint CHECK(toman_price BETWEEN 1 AND 1000000000), updated_at timestamptz NOT NULL DEFAULT now(), CHECK ((iqd_price IS NULL) = (toman_price IS NULL)));
INSERT INTO {{schema}}.vpn_packages (months) VALUES (1), (3), (6), (12) ON CONFLICT (months) DO NOTHING;
