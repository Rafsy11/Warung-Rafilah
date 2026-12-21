-- Migration 033: Commercial SaaS P0 (subscription lifecycle, terms consent, password reset tokens)
-- 100% idempotent, zero row rewrites on existing tables (verify-upgrade safe).
-- SECURITY: core.password_reset_tokens is privileged-only; NEVER grant access to pos_app.

-- 1. Extend core.tenants with commercial subscription, grace period, terms consent, and billing note columns
ALTER TABLE core.tenants
  ADD COLUMN IF NOT EXISTS subscription_ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS grace_days INT NOT NULL DEFAULT 3 CHECK (grace_days >= 0 AND grace_days <= 30),
  ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS terms_version VARCHAR(32),
  ADD COLUMN IF NOT EXISTS billing_note TEXT NOT NULL DEFAULT '';

-- 2. Privileged password reset token registry (SHA-256 token hash only; never store plaintext tokens)
CREATE TABLE IF NOT EXISTS core.password_reset_tokens (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id      UUID NOT NULL REFERENCES core.users(id) ON DELETE CASCADE,
  tenant_id    UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
  token_hash   VARCHAR(64) NOT NULL UNIQUE,
  requested_by VARCHAR(20) NOT NULL DEFAULT 'self' CHECK (requested_by IN ('self', 'platform_admin')),
  expires_at   TIMESTAMPTZ NOT NULL,
  used_at      TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_exp
  ON core.password_reset_tokens (user_id, expires_at DESC);

-- 3. Explicitly revoke access from PUBLIC and least-privilege runtime role pos_app
REVOKE ALL ON TABLE core.password_reset_tokens FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pos_app') THEN
    REVOKE ALL ON TABLE core.password_reset_tokens FROM pos_app;
  END IF;
END $$;
