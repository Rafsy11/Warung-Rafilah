-- Migration 026: Multi-tenant core tables (tenants, outlets, tenant_memberships) & zero-loss backfill
-- 100% idempotent; preserves all existing rows and columns (verify-upgrade safe).

CREATE SCHEMA IF NOT EXISTS core;

-- 1. Core Tenant Registry
CREATE TABLE IF NOT EXISTS core.tenants (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  slug        VARCHAR(80) NOT NULL UNIQUE,
  name        VARCHAR(120) NOT NULL DEFAULT 'Toko Saya',
  plan_tier   VARCHAR(30) NOT NULL DEFAULT 'starter'
    CHECK (plan_tier IN ('starter', 'pro', 'enterprise')),
  status      VARCHAR(20) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'trial', 'suspended', 'archived')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Per-Tenant Outlets (mirrors store_settings profile per outlet for multi-outlet readiness)
CREATE TABLE IF NOT EXISTS core.outlets (
  id                   UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id            UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
  name                 VARCHAR(120) NOT NULL DEFAULT 'Toko Saya',
  subtitle             VARCHAR(160) NOT NULL DEFAULT 'Sistem Kasir & Operasional',
  address              TEXT NOT NULL DEFAULT '',
  phone                VARCHAR(40) NOT NULL DEFAULT '',
  qris_nmid            VARCHAR(64) NOT NULL DEFAULT '',
  qris_image_data      TEXT NOT NULL DEFAULT '',
  receipt_footer       VARCHAR(200) NOT NULL DEFAULT 'Terima kasih telah berbelanja!',
  print_mode           VARCHAR(20) NOT NULL DEFAULT 'browser'
    CHECK (print_mode IN ('browser', 'cups', 'bluetooth')),
  auto_print_receipt   BOOLEAN NOT NULL DEFAULT false,
  onboarding_dismissed BOOLEAN NOT NULL DEFAULT false,
  is_default           BOOLEAN NOT NULL DEFAULT false,
  is_active            BOOLEAN NOT NULL DEFAULT true,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_outlets_tenant
  ON core.outlets (tenant_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_outlets_default_per_tenant
  ON core.outlets (tenant_id)
  WHERE is_default = true;

-- 3. User-to-Tenant Memberships (scoped RBAC + capabilities foundation for Chunk 4)
CREATE TABLE IF NOT EXISTS core.tenant_memberships (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id    UUID NOT NULL REFERENCES core.tenants(id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES core.users(id) ON DELETE CASCADE,
  outlet_id    UUID REFERENCES core.outlets(id) ON DELETE SET NULL,
  role         VARCHAR(20) NOT NULL CHECK (role IN ('owner', 'cashier')),
  capabilities JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active    BOOLEAN NOT NULL DEFAULT true,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_tenant_membership_user UNIQUE (tenant_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_tenant_memberships_user
  ON core.tenant_memberships (user_id, is_active);

CREATE INDEX IF NOT EXISTS idx_tenant_memberships_tenant
  ON core.tenant_memberships (tenant_id, is_active);

-- 4. Deterministic Default & Session-GUC Helper Functions for RLS
CREATE OR REPLACE FUNCTION core.default_tenant_id() RETURNS UUID
LANGUAGE sql IMMUTABLE AS $$
  SELECT '00000000-0000-4000-8000-000000000001'::uuid;
$$;

CREATE OR REPLACE FUNCTION core.default_outlet_id() RETURNS UUID
LANGUAGE sql IMMUTABLE AS $$
  SELECT '00000000-0000-4000-8000-000000000002'::uuid;
$$;

CREATE OR REPLACE FUNCTION core.current_tenant_id() RETURNS UUID
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.current_tenant_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION core.current_outlet_id() RETURNS UUID
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.current_outlet_id', true), '')::uuid;
$$;

-- 5. Keep updated_at current on new core tables
DROP TRIGGER IF EXISTS trg_tenants_updated_at ON core.tenants;
CREATE TRIGGER trg_tenants_updated_at
  BEFORE UPDATE ON core.tenants
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

DROP TRIGGER IF EXISTS trg_outlets_updated_at ON core.outlets;
CREATE TRIGGER trg_outlets_updated_at
  BEFORE UPDATE ON core.outlets
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

DROP TRIGGER IF EXISTS trg_tenant_memberships_updated_at ON core.tenant_memberships;
CREATE TRIGGER trg_tenant_memberships_updated_at
  BEFORE UPDATE ON core.tenant_memberships
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

-- 6. Zero-Loss Backfill: Default Tenant + Default Outlet from core.store_settings & Existing Users
DO $$
DECLARE
  v_store_name           VARCHAR(120) := 'Toko Saya';
  v_store_subtitle       VARCHAR(160) := 'Sistem Kasir & Operasional';
  v_store_address        TEXT := '';
  v_store_phone          VARCHAR(40) := '';
  v_qris_nmid            VARCHAR(64) := '';
  v_qris_image_data      TEXT := '';
  v_receipt_footer       VARCHAR(200) := 'Terima kasih telah berbelanja!';
  v_print_mode           VARCHAR(20) := 'browser';
  v_auto_print           BOOLEAN := false;
  v_onboarding_dismissed BOOLEAN := false;
BEGIN
  IF to_regclass('core.store_settings') IS NOT NULL THEN
    SELECT
      COALESCE(NULLIF(TRIM(store_name), ''), v_store_name),
      COALESCE(NULLIF(TRIM(store_subtitle), ''), v_store_subtitle),
      COALESCE(store_address, ''),
      COALESCE(store_phone, ''),
      COALESCE(qris_nmid, ''),
      COALESCE(qris_image_data, ''),
      COALESCE(NULLIF(TRIM(receipt_footer), ''), v_receipt_footer),
      CASE WHEN print_mode IN ('browser', 'cups', 'bluetooth') THEN print_mode ELSE 'browser' END,
      COALESCE(auto_print_receipt, false),
      COALESCE(onboarding_dismissed, false)
    INTO
      v_store_name,
      v_store_subtitle,
      v_store_address,
      v_store_phone,
      v_qris_nmid,
      v_qris_image_data,
      v_receipt_footer,
      v_print_mode,
      v_auto_print,
      v_onboarding_dismissed
    FROM core.store_settings
    WHERE id = 1
    LIMIT 1;
  END IF;

  INSERT INTO core.tenants (id, slug, name, plan_tier, status)
  VALUES (core.default_tenant_id(), 'default-store', v_store_name, 'starter', 'active')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO core.outlets (
    id, tenant_id, name, subtitle, address, phone,
    qris_nmid, qris_image_data, receipt_footer, print_mode,
    auto_print_receipt, onboarding_dismissed, is_default, is_active
  )
  VALUES (
    core.default_outlet_id(), core.default_tenant_id(),
    v_store_name, v_store_subtitle, v_store_address, v_store_phone,
    v_qris_nmid, v_qris_image_data, v_receipt_footer, v_print_mode,
    v_auto_print, v_onboarding_dismissed, true, true
  )
  ON CONFLICT (id) DO NOTHING;
END $$;

INSERT INTO core.tenant_memberships (tenant_id, user_id, outlet_id, role, is_active)
SELECT
  core.default_tenant_id(),
  u.id,
  core.default_outlet_id(),
  CASE WHEN u.role = 'owner' THEN 'owner' ELSE 'cashier' END,
  u.is_active
FROM core.users u
ON CONFLICT (tenant_id, user_id) DO NOTHING;
