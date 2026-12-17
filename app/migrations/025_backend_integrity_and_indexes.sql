-- Migration 025: Manual sale items support, missing performance indexes, and redundant index cleanup
-- 100% idempotent and preserves all existing rows.

-- 1. Support manual (non-barcode) line items cleanly in warung.sale_items
ALTER TABLE warung.sale_items
  ALTER COLUMN product_id DROP NOT NULL;

ALTER TABLE warung.sale_items
  ADD COLUMN IF NOT EXISTS custom_name TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_sale_items_product_or_custom'
      AND conrelid = 'warung.sale_items'::regclass
  ) THEN
    ALTER TABLE warung.sale_items
      ADD CONSTRAINT chk_sale_items_product_or_custom
      CHECK (product_id IS NOT NULL OR (custom_name IS NOT NULL AND length(trim(custom_name)) > 0));
  END IF;
END $$;

-- 2. Add missing high-impact indexes for reports, cancellation, debt & expiry queries
CREATE INDEX IF NOT EXISTS idx_consignment_ledger_sale_item
  ON warung.consignment_ledger (sale_item_id);

CREATE INDEX IF NOT EXISTS idx_stock_movements_created
  ON warung.stock_movements (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_stock_movements_type_created
  ON warung.stock_movements (movement_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sales_customer_id
  ON warung.sales (customer_id)
  WHERE customer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_debt_ledger_session_id
  ON warung.debt_ledger (session_id)
  WHERE session_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_products_nearest_expiry
  ON warung.products (nearest_expiry_date)
  WHERE nearest_expiry_date IS NOT NULL AND is_active = true;

-- 3. Drop redundant barcode index (already covered by UNIQUE(barcode) constraint)
DROP INDEX IF EXISTS warung.idx_products_barcode;
