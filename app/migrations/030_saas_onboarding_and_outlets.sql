-- Migration 030: SaaS self-service onboarding (user email, tenant trial/archival metadata, least-privilege tenant update grant)
-- Metadata-only & 100% idempotent; preserves all existing rows and columns (verify-upgrade safe).

ALTER TABLE core.users
  ADD COLUMN IF NOT EXISTS email VARCHAR(254);

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_lower
  ON core.users (LOWER(email))
  WHERE email IS NOT NULL;

ALTER TABLE core.tenants
  ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ;

ALTER TABLE core.tenants
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

-- Least-privilege column grant: allow pos_app to archive/rename its own RLS-scoped tenant
-- without ever allowing self-escalation of plan_tier or slug.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pos_app') THEN
    GRANT UPDATE (name, status, deleted_at, updated_at) ON core.tenants TO pos_app;
  END IF;
END $$;
