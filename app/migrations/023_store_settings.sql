-- Migration 023: Dynamic store settings & opt-in feature flags for UMKM SaaS readiness
CREATE SCHEMA IF NOT EXISTS core;

CREATE TABLE IF NOT EXISTS core.store_settings (
  id                   SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  store_name           VARCHAR(120) NOT NULL DEFAULT 'Toko Saya',
  store_subtitle       VARCHAR(160) NOT NULL DEFAULT 'Sistem Kasir & Operasional',
  store_address        TEXT NOT NULL DEFAULT '',
  store_phone          VARCHAR(40) NOT NULL DEFAULT '',
  qris_nmid            VARCHAR(64) NOT NULL DEFAULT '',
  receipt_footer       VARCHAR(200) NOT NULL DEFAULT 'Terima kasih telah berbelanja!',
  auto_print_receipt   BOOLEAN NOT NULL DEFAULT FALSE,
  ppob_enabled         BOOLEAN NOT NULL DEFAULT FALSE,
  onboarding_dismissed BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO core.store_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;
