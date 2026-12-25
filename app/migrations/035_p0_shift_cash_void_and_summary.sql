-- Migration 035: P0 Shift Cash Movements, OPEX Drawer Linkage, Void Metadata & Daily Summary Loyalty Fix
-- 100% additive & idempotent; preserves all existing rows and columns (verify-upgrade safe), FORCE RLS enforced.

-- 1. Append-only per-shift cash drawer movements (petty cash / cash drop / extra float)
CREATE TABLE IF NOT EXISTS warung.cashier_cash_movements (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id     UUID NOT NULL DEFAULT COALESCE(core.current_tenant_id(), core.default_tenant_id())
                  REFERENCES core.tenants(id) ON DELETE CASCADE,
  outlet_id     UUID NOT NULL DEFAULT COALESCE(core.current_outlet_id(), core.default_outlet_id())
                  REFERENCES core.outlets(id) ON DELETE RESTRICT,
  session_id    UUID NOT NULL REFERENCES warung.cashier_sessions(id) ON DELETE CASCADE,
  movement_type VARCHAR(16) NOT NULL CHECK (movement_type IN ('cash_in', 'cash_out')),
  amount        NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  reason        VARCHAR(200) NOT NULL,
  created_by    UUID REFERENCES core.users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cashier_cash_movements_session
  ON warung.cashier_cash_movements (tenant_id, outlet_id, session_id, created_at DESC);

ALTER TABLE warung.cashier_cash_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE warung.cashier_cash_movements FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_cashier_cash_movements_tenant_isolation ON warung.cashier_cash_movements;
CREATE POLICY p_cashier_cash_movements_tenant_isolation ON warung.cashier_cash_movements
  FOR ALL
  USING (
    tenant_id = core.current_tenant_id()
    AND (core.current_outlet_id() IS NULL OR outlet_id = core.current_outlet_id())
  )
  WITH CHECK (
    tenant_id = core.current_tenant_id()
    AND (core.current_outlet_id() IS NULL OR outlet_id = core.current_outlet_id())
  );

-- 2. Expand warung.cashier_sessions with transfer, cash movement, cash OPEX, and voided totals
ALTER TABLE warung.cashier_sessions
  ADD COLUMN IF NOT EXISTS total_transfer_sales NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS total_cash_in        NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS total_cash_out       NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS total_cash_opex      NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS total_voided_sales   NUMERIC(12,2) NOT NULL DEFAULT 0.00;

-- 3. Optional link from cash OPEX entries to a cashier shift drawer
ALTER TABLE warung.operational_expenses
  ADD COLUMN IF NOT EXISTS session_id UUID REFERENCES warung.cashier_sessions(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_operational_expenses_session
  ON warung.operational_expenses (session_id)
  WHERE session_id IS NOT NULL;

-- 4. Completed-sale void/retur audit metadata
ALTER TABLE warung.sales
  ADD COLUMN IF NOT EXISTS voided_at          TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS voided_by          UUID REFERENCES core.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS void_reason        VARCHAR(250),
  ADD COLUMN IF NOT EXISTS void_refund_method VARCHAR(20);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_sales_void_refund_method'
      AND conrelid = 'warung.sales'::regclass
  ) THEN
    ALTER TABLE warung.sales
      ADD CONSTRAINT chk_sales_void_refund_method
      CHECK (void_refund_method IS NULL OR void_refund_method IN ('cash', 'qris', 'transfer', 'split', 'none'));
  END IF;
END $$;

-- 5. Recreate warung.v_daily_summary with security_invoker=true and loyalty_reward_discount deducted from gross_margin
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
    discount,
    COALESCE(loyalty_reward_discount, 0::numeric) AS loyalty_reward_discount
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
  SUM(COALESCE(i.items_margin, 0::numeric)) - SUM(s.discount) - SUM(s.loyalty_reward_discount) AS gross_margin,
  s.tenant_id,
  s.outlet_id
FROM sale_totals s
LEFT JOIN item_totals i ON s.id = i.sale_id
GROUP BY s.tenant_id, s.outlet_id, date_trunc('day', s.created_at)
ORDER BY date_trunc('day', s.created_at) DESC;

-- 6. Least-privilege grants for pos_app runtime role
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pos_app') THEN
    GRANT SELECT, INSERT ON warung.cashier_cash_movements TO pos_app;
    GRANT SELECT ON warung.v_daily_summary TO pos_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA warung TO pos_app;
  END IF;
END $$;
