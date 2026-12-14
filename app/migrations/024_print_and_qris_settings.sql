-- Migration 024: Universal printer mode & static merchant QRIS image data
ALTER TABLE core.store_settings
  ADD COLUMN IF NOT EXISTS print_mode VARCHAR(20) NOT NULL DEFAULT 'browser'
    CHECK (print_mode IN ('browser', 'cups', 'bluetooth')),
  ADD COLUMN IF NOT EXISTS qris_image_data TEXT NOT NULL DEFAULT '';
