-- Migration 027: Add tenant_id & outlet_id across core/warung tables, tenant-scoped unique constraints,
-- composite indexes, trigger updates, and security_invoker daily summary view.
-- 100% idempotent; never alters existing column values on existing rows (verify-upgrade safe).

-- 1. Core session & audit tables
ALTER TABLE core.sessions
  ADD COLUMN IF NOT EXISTS tenant_id UUID,
  ADD COLUMN IF NOT EXISTS outlet_id UUID;

UPDATE core.sessions s
SET
  tenant_id = COALESCE(
    (SELECT m.tenant_id FROM core.tenant_memberships m WHERE m.user_id = s.user_id ORDER BY m.created_at ASC LIMIT 1),
    core.default_tenant_id()
  ),
  outlet_id = COALESCE(
    (SELECT m.outlet_id FROM core.tenant_memberships m WHERE m.user_id = s.user_id ORDER BY m.created_at ASC LIMIT 1),
    core.default_outlet_id()
  )
WHERE s.tenant_id IS NULL OR s.outlet_id IS NULL;

ALTER TABLE core.sessions
  ALTER COLUMN tenant_id SET NOT NULL,
  ALTER COLUMN tenant_id SET DEFAULT COALESCE(core.current_tenant_id(), core.default_tenant_id()),
  ALTER COLUMN outlet_id SET NOT NULL,
  ALTER COLUMN outlet_id SET DEFAULT COALESCE(core.current_outlet_id(), core.default_outlet_id());

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sessions_tenant' AND conrelid = 'core.sessions'::regclass) THEN
    ALTER TABLE core.sessions ADD CONSTRAINT fk_sessions_tenant FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sessions_outlet' AND conrelid = 'core.sessions'::regclass) THEN
    ALTER TABLE core.sessions ADD CONSTRAINT fk_sessions_outlet FOREIGN KEY (outlet_id) REFERENCES core.outlets(id) ON DELETE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_sessions_tenant_user
  ON core.sessions (tenant_id, user_id);

-- Audit logs: tenant_id is nullable so pre-auth failed login events can be recorded without a tenant
ALTER TABLE core.audit_logs
  ADD COLUMN IF NOT EXISTS tenant_id UUID;

UPDATE core.audit_logs
SET tenant_id = core.default_tenant_id()
WHERE tenant_id IS NULL AND user_id IS NOT NULL;

ALTER TABLE core.audit_logs
  ALTER COLUMN tenant_id SET DEFAULT core.current_tenant_id();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_audit_logs_tenant' AND conrelid = 'core.audit_logs'::regclass) THEN
    ALTER TABLE core.audit_logs ADD CONSTRAINT fk_audit_logs_tenant FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant_created
  ON core.audit_logs (tenant_id, created_at DESC);

DO $$
BEGIN
  IF to_regclass('core.audit_log') IS NOT NULL THEN
    ALTER TABLE core.audit_log ADD COLUMN IF NOT EXISTS tenant_id UUID;
    UPDATE core.audit_log SET tenant_id = core.default_tenant_id() WHERE tenant_id IS NULL;
    ALTER TABLE core.audit_log ALTER COLUMN tenant_id SET DEFAULT core.current_tenant_id();
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_audit_log_tenant' AND conrelid = 'core.audit_log'::regclass) THEN
      ALTER TABLE core.audit_log ADD CONSTRAINT fk_audit_log_tenant FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE SET NULL;
    END IF;
  END IF;
END $$;

-- 2. Operational warung.* tables: add tenant_id + outlet_id via metadata-only NOT NULL DEFAULT
--    (avoids row rewrites & avoids firing BEFORE UPDATE updated_at triggers so verify-upgrade stays exact)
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
    EXECUTE format(
      'ALTER TABLE warung.%I
         ADD COLUMN IF NOT EXISTS tenant_id UUID NOT NULL DEFAULT ''00000000-0000-4000-8000-000000000001''::uuid,
         ADD COLUMN IF NOT EXISTS outlet_id UUID NOT NULL DEFAULT ''00000000-0000-4000-8000-000000000002''::uuid',
      v_table
    );

    EXECUTE format(
      'ALTER TABLE warung.%I
         ALTER COLUMN tenant_id SET DEFAULT COALESCE(core.current_tenant_id(), core.default_tenant_id()),
         ALTER COLUMN outlet_id SET DEFAULT COALESCE(core.current_outlet_id(), core.default_outlet_id())',
      v_table
    );

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'fk_' || v_table || '_tenant'
        AND conrelid = ('warung.' || v_table)::regclass
    ) THEN
      EXECUTE format(
        'ALTER TABLE warung.%I ADD CONSTRAINT %I FOREIGN KEY (tenant_id) REFERENCES core.tenants(id) ON DELETE CASCADE',
        v_table, 'fk_' || v_table || '_tenant'
      );
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'fk_' || v_table || '_outlet'
        AND conrelid = ('warung.' || v_table)::regclass
    ) THEN
      EXECUTE format(
        'ALTER TABLE warung.%I ADD CONSTRAINT %I FOREIGN KEY (outlet_id) REFERENCES core.outlets(id) ON DELETE RESTRICT',
        v_table, 'fk_' || v_table || '_outlet'
      );
    END IF;
  END LOOP;
END $$;

-- 3. Replace global unique constraints with tenant/outlet-scoped unique indexes
ALTER TABLE warung.products DROP CONSTRAINT IF EXISTS products_barcode_key;
DROP INDEX IF EXISTS warung.uq_products_barcode;
CREATE UNIQUE INDEX IF NOT EXISTS uq_products_tenant_outlet_barcode
  ON warung.products (tenant_id, outlet_id, barcode);

ALTER TABLE warung.sales DROP CONSTRAINT IF EXISTS sales_transaction_code_key;
DROP INDEX IF EXISTS warung.sales_transaction_code_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_tenant_transaction_code
  ON warung.sales (tenant_id, transaction_code);

DROP INDEX IF EXISTS warung.sales_checkout_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_tenant_checkout_key
  ON warung.sales (tenant_id, checkout_key)
  WHERE checkout_key IS NOT NULL;

-- 4. Composite tenant-leading indexes for fast RLS-filtered lookups & reports
CREATE INDEX IF NOT EXISTS idx_products_tenant_outlet_active
  ON warung.products (tenant_id, outlet_id, is_active, name);

CREATE INDEX IF NOT EXISTS idx_sales_tenant_outlet_created
  ON warung.sales (tenant_id, outlet_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sale_items_tenant_sale
  ON warung.sale_items (tenant_id, sale_id);

CREATE INDEX IF NOT EXISTS idx_stock_movements_tenant_created
  ON warung.stock_movements (tenant_id, outlet_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_customers_tenant_outlet_active
  ON warung.customers (tenant_id, outlet_id, is_active, name);

CREATE INDEX IF NOT EXISTS idx_debt_ledger_tenant_customer
  ON warung.debt_ledger (tenant_id, customer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_cashier_sessions_tenant_cashier_status
  ON warung.cashier_sessions (tenant_id, outlet_id, cashier_id, status);

CREATE INDEX IF NOT EXISTS idx_consignment_ledger_tenant_status
  ON warung.consignment_ledger (tenant_id, outlet_id, status);

CREATE INDEX IF NOT EXISTS idx_discounts_tenant_outlet_active
  ON warung.discounts (tenant_id, outlet_id, is_active);

CREATE INDEX IF NOT EXISTS idx_pricing_tiers_tenant_product
  ON warung.product_pricing_tiers (tenant_id, product_id, min_qty);

CREATE INDEX IF NOT EXISTS idx_conversion_map_tenant
  ON warung.product_conversion_map (tenant_id, outlet_id, source_product_id);

CREATE INDEX IF NOT EXISTS idx_price_history_tenant_product
  ON warung.product_price_history (tenant_id, product_id, changed_at DESC);

-- 5. Update operational triggers to propagate tenant_id & outlet_id cleanly
CREATE OR REPLACE FUNCTION warung.fn_log_price_change()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE change_source TEXT;
BEGIN
  change_source := COALESCE(NULLIF(current_setting('app.price_change_source', true), ''), 'manual');
  IF change_source NOT IN ('manual', 'ai_command', 'quick_add', 'reactivation', 'bulk_update') THEN
    change_source := 'manual';
  END IF;
  IF OLD.sell_price IS DISTINCT FROM NEW.sell_price OR OLD.cost_price IS DISTINCT FROM NEW.cost_price THEN
    INSERT INTO warung.product_price_history
      (tenant_id, outlet_id, product_id, old_sell_price, new_sell_price, old_cost_price, new_cost_price, source)
    VALUES
      (NEW.tenant_id, NEW.outlet_id, NEW.id, OLD.sell_price, NEW.sell_price, OLD.cost_price, NEW.cost_price, change_source);
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION warung.snapshot_movement_cost()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.cost_price_snapshot IS NULL THEN
    SELECT cost_price
    INTO NEW.cost_price_snapshot
    FROM warung.products
    WHERE id = NEW.product_id
      AND tenant_id = NEW.tenant_id;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION core.revoke_membership_sessions()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF OLD.role IS DISTINCT FROM NEW.role
     OR OLD.is_active IS DISTINCT FROM NEW.is_active
     OR OLD.outlet_id IS DISTINCT FROM NEW.outlet_id THEN
    DELETE FROM core.sessions
    WHERE user_id = NEW.user_id
      AND tenant_id = NEW.tenant_id;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_revoke_membership_sessions ON core.tenant_memberships;
CREATE TRIGGER trg_revoke_membership_sessions
  AFTER UPDATE ON core.tenant_memberships
  FOR EACH ROW EXECUTE FUNCTION core.revoke_membership_sessions();

-- 6. Recreate warung.v_daily_summary with tenant/outlet grouping & security_invoker=true so RLS applies
DROP VIEW IF EXISTS warung.v_daily_summary;
CREATE VIEW warung.v_daily_summary WITH (security_invoker = true) AS
WITH sale_totals AS (
  SELECT
    id,
    tenant_id,
    outlet_id,
    created_at,
    total_amount,
    payment_method,
    split_cash_amount,
    split_qris_amount,
    discount
  FROM warung.sales
  WHERE status = 'completed'
),
item_totals AS (
  SELECT
    si.sale_id,
    SUM(
      si.subtotal - COALESCE(
        si.consignment_cost_snapshot,
        (SELECT cl.cost_share FROM warung.consignment_ledger cl WHERE cl.sale_item_id = si.id LIMIT 1),
        si.cost_price_snapshot
      ) * si.qty
    ) AS items_margin
  FROM warung.sale_items si
  GROUP BY si.sale_id
)
SELECT
  date_trunc('day', s.created_at) AS sale_date,
  COUNT(DISTINCT s.id) AS transaction_count,
  SUM(s.total_amount) AS gross_revenue,
  SUM(
    CASE
      WHEN s.payment_method = 'cash' THEN s.total_amount
      WHEN s.payment_method = 'split' THEN s.split_cash_amount
      ELSE 0::numeric
    END
  ) AS cash_revenue,
  SUM(
    CASE
      WHEN s.payment_method = 'qris' THEN s.total_amount
      WHEN s.payment_method = 'split' THEN s.split_qris_amount
      ELSE 0::numeric
    END
  ) AS qris_revenue,
  SUM(
    CASE
      WHEN s.payment_method = 'transfer' THEN s.total_amount
      ELSE 0::numeric
    END
  ) AS transfer_revenue,
  SUM(COALESCE(i.items_margin, 0::numeric)) - SUM(s.discount) AS gross_margin,
  s.tenant_id,
  s.outlet_id
FROM sale_totals s
LEFT JOIN item_totals i ON s.id = i.sale_id
GROUP BY s.tenant_id, s.outlet_id, date_trunc('day', s.created_at)
ORDER BY date_trunc('day', s.created_at) DESC;
