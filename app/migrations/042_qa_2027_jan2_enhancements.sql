-- Migration 042: Quality Analysis Jan 2, 2027 Enhancements
-- Covers:
--   - QA2-03: Primary owner membership backfill handled post-migration via app/scripts/backfill-qa-2027-jan2.mjs
--   - QA2-05: Default split_payment_enabled = true on outlets & store_settings (existing rows backfilled via app/scripts/backfill-qa-2027-jan2.mjs)
--   - QA2-08: Monotonic batch_seq tie-breaker for deterministic FEFO + FIFO deduction ordering
--   - QA2-11: batch_id link on warung.stock_movements to associate proof photos with product batches
--   - QA2-12: Weekly/monthly stock trend notification categories + idempotent dedupe_key unique index
-- 100% strictly additive DDL & idempotent (zero row mutations on existing columns); preserves FORCE RLS tenant isolation.

-- 1. QA2-05: Enable Split Payment (Tunai + QRIS) by default for new outlets
-- Note: Pre-existing outlets and legacy default-outlet owner memberships (QA2-03) are backfilled post-migration via app/scripts/backfill-qa-2027-jan2.mjs
ALTER TABLE core.outlets
  ALTER COLUMN split_payment_enabled SET DEFAULT true;

DO $$
BEGIN
  IF to_regclass('core.store_settings') IS NOT NULL THEN
    ALTER TABLE core.store_settings
      ALTER COLUMN split_payment_enabled SET DEFAULT true;
  END IF;
END $$;

-- 3. QA2-08: Monotonic sequence tie-breaker on warung.product_batches for strict FEFO + FIFO ordering
ALTER TABLE warung.product_batches
  ADD COLUMN IF NOT EXISTS batch_seq BIGSERIAL;

DROP INDEX IF EXISTS warung.idx_product_batches_fefo;
CREATE INDEX IF NOT EXISTS idx_product_batches_fefo
  ON warung.product_batches (
    tenant_id,
    outlet_id,
    product_id,
    expiry_date ASC NULLS LAST,
    received_at ASC,
    batch_seq ASC
  )
  WHERE qty_remaining > 0;

-- 4. QA2-11: Link stock_movements (and its proof_image_data) back to product_batches
ALTER TABLE warung.stock_movements
  ADD COLUMN IF NOT EXISTS batch_id UUID NULL
    REFERENCES warung.product_batches(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_stock_movements_batch_id
  ON warung.stock_movements (tenant_id, outlet_id, batch_id, created_at DESC)
  WHERE batch_id IS NOT NULL;

-- 5. QA2-12: Weekly & monthly stock trend notification categories + idempotent deduplication key
ALTER TABLE warung.owner_notifications
  ADD COLUMN IF NOT EXISTS dedupe_key VARCHAR(120) NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_owner_notifications_dedupe
  ON warung.owner_notifications (tenant_id, outlet_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

DO $$
DECLARE
  c_name text;
BEGIN
  FOR c_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'warung'
      AND rel.relname = 'owner_notifications'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%category%'
  LOOP
    EXECUTE format('ALTER TABLE warung.owner_notifications DROP CONSTRAINT %I', c_name);
  END LOOP;

  ALTER TABLE warung.owner_notifications
    ADD CONSTRAINT chk_owner_notifications_category
    CHECK (
      category IN (
        'warehouse_restock',
        'warehouse_product_create',
        'discount_proposal',
        'single_session_alert',
        'shift_early_close',
        'stock_trend_weekly',
        'stock_trend_monthly'
      )
    );
END $$;

-- 6. Refresh runtime sequence grants for pos_app
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pos_app') THEN
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA warung TO pos_app;
  END IF;
END $$;
