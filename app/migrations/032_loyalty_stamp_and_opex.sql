-- Migration 032: Loyalty Stamp CRM (non-bon) & Operational Expenses (OPEX)
-- 100% idempotent, zero row rewrites on existing tables (verify-upgrade safe), FORCE RLS enforced.

-- 1. Extend warung.customers with Loyalty Stamp columns (no new debt/credit columns)
ALTER TABLE warung.customers
  ADD COLUMN IF NOT EXISTS phone_normalized VARCHAR(20),
  ADD COLUMN IF NOT EXISTS stamp_balance INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS lifetime_stamps INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_visits INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_visit_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_customers_stamp_balance_nonneg'
      AND conrelid = 'warung.customers'::regclass
  ) THEN
    ALTER TABLE warung.customers
      ADD CONSTRAINT chk_customers_stamp_balance_nonneg
      CHECK (stamp_balance >= 0 AND lifetime_stamps >= 0 AND total_visits >= 0);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_tenant_outlet_phone_norm
  ON warung.customers (tenant_id, outlet_id, phone_normalized)
  WHERE phone_normalized IS NOT NULL AND is_active = true;

-- 2. Extend warung.sales with Loyalty Stamp transaction snapshots & update amount invariant
ALTER TABLE warung.sales
  ADD COLUMN IF NOT EXISTS loyalty_stamps_earned INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS loyalty_stamps_redeemed INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS loyalty_reward_discount NUMERIC(12,2) NOT NULL DEFAULT 0;

ALTER TABLE warung.sales DROP CONSTRAINT IF EXISTS sales_valid_amounts_v22;
ALTER TABLE warung.sales ADD CONSTRAINT sales_valid_amounts_v22
  CHECK (
    subtotal >= 0
    AND discount >= 0
    AND COALESCE(loyalty_reward_discount, 0) >= 0
    AND total_amount = subtotal - discount - COALESCE(loyalty_reward_discount, 0)
    AND total_amount >= 0
    AND payment_received >= 0
    AND change_given >= 0
    AND COALESCE(split_cash_amount, 0) >= 0
    AND COALESCE(split_qris_amount, 0) >= 0
  ) NOT VALID;

-- 3. Per-tenant Loyalty Stamp Program configuration
CREATE TABLE IF NOT EXISTS warung.loyalty_programs (
  id                     UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id              UUID NOT NULL DEFAULT COALESCE(core.current_tenant_id(), core.default_tenant_id())
                           REFERENCES core.tenants(id) ON DELETE CASCADE,
  enabled                BOOLEAN NOT NULL DEFAULT true,
  program_name           VARCHAR(80) NOT NULL DEFAULT 'Kartu Stempel Member',
  stamps_target          INTEGER NOT NULL DEFAULT 10 CHECK (stamps_target BETWEEN 2 AND 50),
  min_spend_per_stamp    NUMERIC(12,2) NOT NULL DEFAULT 10000 CHECK (min_spend_per_stamp >= 0),
  reward_discount_amount NUMERIC(12,2) NOT NULL DEFAULT 5000 CHECK (reward_discount_amount > 0),
  earn_on_redemption     BOOLEAN NOT NULL DEFAULT false,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_loyalty_programs_tenant UNIQUE (tenant_id)
);

DROP TRIGGER IF EXISTS trg_loyalty_programs_updated_at ON warung.loyalty_programs;
CREATE TRIGGER trg_loyalty_programs_updated_at
  BEFORE UPDATE ON warung.loyalty_programs
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

-- 4. Append-only Loyalty Stamp Ledger (supports atomic earn, redeem, void_reversal, manual_adjust)
CREATE TABLE IF NOT EXISTS warung.loyalty_stamp_ledger (
  id            BIGSERIAL PRIMARY KEY,
  tenant_id     UUID NOT NULL DEFAULT COALESCE(core.current_tenant_id(), core.default_tenant_id())
                  REFERENCES core.tenants(id) ON DELETE CASCADE,
  outlet_id     UUID NOT NULL DEFAULT COALESCE(core.current_outlet_id(), core.default_outlet_id())
                  REFERENCES core.outlets(id) ON DELETE RESTRICT,
  customer_id   UUID NOT NULL REFERENCES warung.customers(id) ON DELETE CASCADE,
  sale_id       UUID REFERENCES warung.sales(id) ON DELETE SET NULL,
  entry_type    VARCHAR(24) NOT NULL CHECK (entry_type IN ('earn', 'redeem', 'void_reversal', 'manual_adjust')),
  stamps_delta  INTEGER NOT NULL,
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  note          TEXT,
  created_by    UUID REFERENCES core.users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_loyalty_stamp_ledger_customer_created
  ON warung.loyalty_stamp_ledger (tenant_id, outlet_id, customer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_loyalty_stamp_ledger_sale
  ON warung.loyalty_stamp_ledger (sale_id)
  WHERE sale_id IS NOT NULL;

-- 5. Operational Expenses (OPEX) for real Net Profit calculation
CREATE TABLE IF NOT EXISTS warung.operational_expenses (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id      UUID NOT NULL DEFAULT COALESCE(core.current_tenant_id(), core.default_tenant_id())
                   REFERENCES core.tenants(id) ON DELETE CASCADE,
  outlet_id      UUID NOT NULL DEFAULT COALESCE(core.current_outlet_id(), core.default_outlet_id())
                   REFERENCES core.outlets(id) ON DELETE RESTRICT,
  expense_date   DATE NOT NULL,
  category       VARCHAR(40) NOT NULL CHECK (
                   category IN (
                     'listrik_air',
                     'sewa',
                     'gaji',
                     'kemasan',
                     'internet_telekom',
                     'transportasi',
                     'perawatan',
                     'lainnya'
                   )
                 ),
  description    VARCHAR(200) NOT NULL,
  amount         NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  payment_source VARCHAR(20) NOT NULL DEFAULT 'cash' CHECK (payment_source IN ('cash', 'transfer', 'qris')),
  created_by     UUID REFERENCES core.users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_operational_expenses_scope_date
  ON warung.operational_expenses (tenant_id, outlet_id, expense_date DESC, created_at DESC);

DROP TRIGGER IF EXISTS trg_operational_expenses_updated_at ON warung.operational_expenses;
CREATE TRIGGER trg_operational_expenses_updated_at
  BEFORE UPDATE ON warung.operational_expenses
  FOR EACH ROW EXECUTE FUNCTION core.set_updated_at();

-- 6. Least-privilege grants & FORCE RLS for pos_app
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pos_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      warung.loyalty_programs,
      warung.loyalty_stamp_ledger,
      warung.operational_expenses
    TO pos_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA warung TO pos_app;
  END IF;
END $$;

ALTER TABLE warung.loyalty_programs ENABLE ROW LEVEL SECURITY;
ALTER TABLE warung.loyalty_programs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_loyalty_programs_tenant_isolation ON warung.loyalty_programs;
CREATE POLICY p_loyalty_programs_tenant_isolation ON warung.loyalty_programs
  FOR ALL
  USING (tenant_id = core.current_tenant_id())
  WITH CHECK (tenant_id = core.current_tenant_id());

ALTER TABLE warung.loyalty_stamp_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE warung.loyalty_stamp_ledger FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_loyalty_stamp_ledger_tenant_isolation ON warung.loyalty_stamp_ledger;
CREATE POLICY p_loyalty_stamp_ledger_tenant_isolation ON warung.loyalty_stamp_ledger
  FOR ALL
  USING (
    tenant_id = core.current_tenant_id()
    AND (core.current_outlet_id() IS NULL OR outlet_id = core.current_outlet_id())
  )
  WITH CHECK (
    tenant_id = core.current_tenant_id()
    AND (core.current_outlet_id() IS NULL OR outlet_id = core.current_outlet_id())
  );

ALTER TABLE warung.operational_expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE warung.operational_expenses FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_operational_expenses_tenant_isolation ON warung.operational_expenses;
CREATE POLICY p_operational_expenses_tenant_isolation ON warung.operational_expenses
  FOR ALL
  USING (
    tenant_id = core.current_tenant_id()
    AND (core.current_outlet_id() IS NULL OR outlet_id = core.current_outlet_id())
  )
  WITH CHECK (
    tenant_id = core.current_tenant_id()
    AND (core.current_outlet_id() IS NULL OR outlet_id = core.current_outlet_id())
  );
