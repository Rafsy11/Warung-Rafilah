-- Migration 037: Warehouse restock proof photo & discount category scope / validity period
-- 100% additive & idempotent; preserves all existing rows and FORCE RLS policies for pos_app.

-- 1. Extend warung.discounts to support category-scoped and time-bounded promotions
DO $$
DECLARE
  con_name text;
BEGIN
  FOR con_name IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'warung.discounts'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%discount_type%'
  LOOP
    EXECUTE format('ALTER TABLE warung.discounts DROP CONSTRAINT %I', con_name);
  END LOOP;
END $$;

ALTER TABLE warung.discounts
  ADD CONSTRAINT discounts_discount_type_check
  CHECK (discount_type IN ('global', 'product', 'category'));

ALTER TABLE warung.discounts
  ADD COLUMN IF NOT EXISTS target_category VARCHAR(50),
  ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_discounts_category_active
  ON warung.discounts (tenant_id, outlet_id, LOWER(target_category))
  WHERE is_active = true AND discount_type = 'category' AND target_category IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_discounts_validity
  ON warung.discounts (tenant_id, outlet_id, starts_at, expires_at)
  WHERE is_active = true;

-- 2. Store compressed proof-of-receipt photos on stock movements (warehouse receiving)
ALTER TABLE warung.stock_movements
  ADD COLUMN IF NOT EXISTS proof_image_data TEXT;
