-- Migration 034: Desktop unified session family + single-use opaque auth grants
-- 100% idempotent, zero row rewrites on existing tables (verify-upgrade safe).
-- SECURITY: core.desktop_auth_grants is privileged-only; NEVER grant access to pos_app.

-- 1. Link web and desktop sessions belonging to the same login family
ALTER TABLE core.sessions
  ADD COLUMN IF NOT EXISTS session_family_id UUID;

CREATE INDEX IF NOT EXISTS idx_sessions_family_id
  ON core.sessions (session_family_id)
  WHERE session_family_id IS NOT NULL;

-- 2. Single-use opaque grant registry for WebView -> Rust sync session exchange
--    Stores SHA-256 hash only; raw opaque code is never persisted or logged.
CREATE TABLE IF NOT EXISTS core.desktop_auth_grants (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  token_hash        VARCHAR(64) NOT NULL UNIQUE,
  user_id           UUID NOT NULL REFERENCES core.users(id) ON DELETE CASCADE,
  tenant_id         UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
  outlet_id         UUID NOT NULL REFERENCES core.outlets(id) ON DELETE CASCADE,
  session_family_id UUID NOT NULL,
  expires_at        TIMESTAMPTZ NOT NULL,
  used_at           TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_desktop_auth_grants_exp
  ON core.desktop_auth_grants (expires_at)
  WHERE used_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_desktop_auth_grants_family
  ON core.desktop_auth_grants (session_family_id);

-- 3. Explicitly revoke access from PUBLIC and least-privilege runtime role pos_app
REVOKE ALL ON TABLE core.desktop_auth_grants FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pos_app') THEN
    REVOKE ALL ON TABLE core.desktop_auth_grants FROM pos_app;
  END IF;
END $$;
