-- Migration 028: PostgreSQL Row-Level Security (RLS) policies & least-privilege pos_app runtime role
-- 100% idempotent; enforces hard database-engine tenant & outlet isolation.

-- 1. Create non-superuser NOLOGIN runtime role (no hardcoded credentials; assumed via SET LOCAL ROLE pos_app
--    or inherited by a dedicated SaaS login role without BYPASSRLS).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pos_app') THEN
    CREATE ROLE pos_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  ELSE
    ALTER ROLE pos_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
END $$;

-- 2. Least-privilege schema, table, sequence, and function grants for pos_app
GRANT USAGE ON SCHEMA core, warung, public TO pos_app;

GRANT SELECT ON core.tenants TO pos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON core.outlets, core.tenant_memberships, core.sessions TO pos_app;
GRANT SELECT, INSERT, UPDATE ON core.users, core.store_settings TO pos_app;
GRANT SELECT, INSERT ON core.audit_logs TO pos_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  warung.products,
  warung.sales,
  warung.sale_items,
  warung.stock_movements,
  warung.customers,
  warung.debt_ledger,
  warung.cashier_sessions,
  warung.consignment_ledger,
  warung.discounts,
  warung.product_pricing_tiers,
  warung.product_conversion_map,
  warung.product_price_history
TO pos_app;

GRANT SELECT ON warung.v_daily_summary, warung.schema_migrations TO pos_app;
GRANT SELECT, INSERT, UPDATE ON warung.local_master_products TO pos_app;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA core, warung TO pos_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA core, warung TO pos_app;

-- 3. Enable & FORCE Row-Level Security on core multi-tenant tables
ALTER TABLE core.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.tenants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_tenants_isolation ON core.tenants;
CREATE POLICY p_tenants_isolation ON core.tenants
  FOR ALL
  USING (id = core.current_tenant_id())
  WITH CHECK (id = core.current_tenant_id());

ALTER TABLE core.outlets ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.outlets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_outlets_isolation ON core.outlets;
CREATE POLICY p_outlets_isolation ON core.outlets
  FOR ALL
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

ALTER TABLE core.tenant_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.tenant_memberships FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_tenant_memberships_isolation ON core.tenant_memberships;
CREATE POLICY p_tenant_memberships_isolation ON core.tenant_memberships
  FOR ALL
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

ALTER TABLE core.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.sessions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_sessions_isolation ON core.sessions;
CREATE POLICY p_sessions_isolation ON core.sessions
  FOR ALL
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

ALTER TABLE core.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.audit_logs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_audit_logs_select ON core.audit_logs;
DROP POLICY IF EXISTS p_audit_logs_insert ON core.audit_logs;
DROP POLICY IF EXISTS p_audit_logs_modify ON core.audit_logs;
CREATE POLICY p_audit_logs_select ON core.audit_logs
  FOR SELECT
  USING (tenant_id = core.current_tenant_id());
CREATE POLICY p_audit_logs_insert ON core.audit_logs
  FOR INSERT
  WITH CHECK (tenant_id IS NULL OR tenant_id = core.current_tenant_id());
CREATE POLICY p_audit_logs_modify ON core.audit_logs
  FOR UPDATE
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

DO $$
BEGIN
  IF to_regclass('core.audit_log') IS NOT NULL THEN
    GRANT SELECT, INSERT ON core.audit_log TO pos_app;
    ALTER TABLE core.audit_log ENABLE ROW LEVEL SECURITY;
    ALTER TABLE core.audit_log FORCE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS p_audit_log_select ON core.audit_log;
    DROP POLICY IF EXISTS p_audit_log_insert ON core.audit_log;
    CREATE POLICY p_audit_log_select ON core.audit_log
      FOR SELECT
      USING (tenant_id = core.current_tenant_id());
    CREATE POLICY p_audit_log_insert ON core.audit_log
      FOR INSERT
      WITH CHECK (tenant_id IS NULL OR tenant_id = core.current_tenant_id());
  END IF;
END $$;

-- 4. Enable & FORCE Row-Level Security on all 12 operational warung.* tables
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'products',
    'sales',
    'sale_items',
    'stock_movements',
    'customers',
    'debt_ledger',
    'cashier_sessions',
    'consignment_ledger',
    'discounts',
    'product_pricing_tiers',
    'product_conversion_map',
    'product_price_history'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE warung.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE warung.%I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('DROP POLICY IF EXISTS %I ON warung.%I', 'p_' || v_table || '_tenant_isolation', v_table);
    EXECUTE format(
      'CREATE POLICY %I ON warung.%I
         FOR ALL
         USING (
           tenant_id = core.current_tenant_id()
           AND (core.current_outlet_id() IS NULL OR outlet_id = core.current_outlet_id())
         )
         WITH CHECK (
           tenant_id = core.current_tenant_id()
           AND (core.current_outlet_id() IS NULL OR outlet_id = core.current_outlet_id())
         )',
      'p_' || v_table || '_tenant_isolation',
      v_table
    );
  END LOOP;
END $$;
