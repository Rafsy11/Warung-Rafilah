-- Migration 029: Optional split & transfer/EDC payment toggles + 58mm/80mm receipt paper width
-- Metadata-only NOT NULL DEFAULT columns: zero table rewrites, 100% idempotent, verify-upgrade safe.

ALTER TABLE core.outlets
  ADD COLUMN IF NOT EXISTS split_payment_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS transfer_payment_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS receipt_paper_width SMALLINT NOT NULL DEFAULT 58;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_outlets_receipt_paper_width'
      AND conrelid = 'core.outlets'::regclass
  ) THEN
    ALTER TABLE core.outlets
      ADD CONSTRAINT chk_outlets_receipt_paper_width
      CHECK (receipt_paper_width IN (58, 80));
  END IF;
END $$;

ALTER TABLE core.store_settings
  ADD COLUMN IF NOT EXISTS split_payment_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS transfer_payment_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS receipt_paper_width SMALLINT NOT NULL DEFAULT 58;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_store_settings_receipt_paper_width'
      AND conrelid = 'core.store_settings'::regclass
  ) THEN
    ALTER TABLE core.store_settings
      ADD CONSTRAINT chk_store_settings_receipt_paper_width
      CHECK (receipt_paper_width IN (58, 80));
  END IF;
END $$;
