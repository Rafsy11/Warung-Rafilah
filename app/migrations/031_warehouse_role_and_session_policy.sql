-- Migration 031: Warehouse read-only role ('warehouse') & configurable bounded login session policy (1-72h)
-- 100% idempotent, zero table rewrites on metadata defaults, verify-upgrade safe.

-- 1. Expand role CHECK constraint on core.users to include 'warehouse'
DO $$
DECLARE
  v_conname TEXT;
BEGIN
  FOR v_conname IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
    WHERE c.conrelid = 'core.users'::regclass
      AND c.contype = 'c'
      AND a.attname = 'role'
      AND c.conname <> 'chk_users_role_v2'
  LOOP
    EXECUTE format('ALTER TABLE core.users DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_users_role_v2'
      AND conrelid = 'core.users'::regclass
  ) THEN
    ALTER TABLE core.users
      ADD CONSTRAINT chk_users_role_v2
      CHECK (role IN ('owner', 'cashier', 'warehouse', 'agent_operator'));
  END IF;
END $$;

-- 2. Expand role CHECK constraint on core.tenant_memberships to include 'warehouse'
DO $$
DECLARE
  v_conname TEXT;
BEGIN
  FOR v_conname IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
    WHERE c.conrelid = 'core.tenant_memberships'::regclass
      AND c.contype = 'c'
      AND a.attname = 'role'
      AND c.conname <> 'chk_tenant_memberships_role_v2'
  LOOP
    EXECUTE format('ALTER TABLE core.tenant_memberships DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_tenant_memberships_role_v2'
      AND conrelid = 'core.tenant_memberships'::regclass
  ) THEN
    ALTER TABLE core.tenant_memberships
      ADD CONSTRAINT chk_tenant_memberships_role_v2
      CHECK (role IN ('owner', 'cashier', 'warehouse'));
  END IF;
END $$;

-- 3. Bounded login session duration (1-72 hours) & remember-me policy per outlet
ALTER TABLE core.outlets
  ADD COLUMN IF NOT EXISTS session_duration_hours SMALLINT NOT NULL DEFAULT 24,
  ADD COLUMN IF NOT EXISTS remember_me_enabled BOOLEAN NOT NULL DEFAULT true;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_outlets_session_duration_hours'
      AND conrelid = 'core.outlets'::regclass
  ) THEN
    ALTER TABLE core.outlets
      ADD CONSTRAINT chk_outlets_session_duration_hours
      CHECK (session_duration_hours BETWEEN 1 AND 72);
  END IF;
END $$;

-- 4. Mirror session policy columns on legacy single-store core.store_settings
ALTER TABLE core.store_settings
  ADD COLUMN IF NOT EXISTS session_duration_hours SMALLINT NOT NULL DEFAULT 24,
  ADD COLUMN IF NOT EXISTS remember_me_enabled BOOLEAN NOT NULL DEFAULT true;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_store_settings_session_duration_hours'
      AND conrelid = 'core.store_settings'::regclass
  ) THEN
    ALTER TABLE core.store_settings
      ADD CONSTRAINT chk_store_settings_session_duration_hours
      CHECK (session_duration_hours BETWEEN 1 AND 72);
  END IF;
END $$;
