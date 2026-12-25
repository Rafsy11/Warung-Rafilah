-- Migration 036: Owner Notifications & Warehouse Receiving / Discount Proposals
-- 100% additive & idempotent; preserves all existing rows and enforces FORCE RLS for pos_app.

-- 1. Tenant/outlet-scoped notifications & approval inbox for Owners
CREATE TABLE IF NOT EXISTS warung.owner_notifications (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id       UUID NOT NULL DEFAULT COALESCE(core.current_tenant_id(), core.default_tenant_id())
                    REFERENCES core.tenants(id) ON DELETE CASCADE,
  outlet_id       UUID NOT NULL DEFAULT COALESCE(core.current_outlet_id(), core.default_outlet_id())
                    REFERENCES core.outlets(id) ON DELETE RESTRICT,
  actor_user_id   UUID REFERENCES core.users(id) ON DELETE SET NULL,
  actor_name      VARCHAR(120) NOT NULL DEFAULT '',
  category        VARCHAR(40) NOT NULL CHECK (
                    category IN (
                      'warehouse_restock',
                      'warehouse_product_create',
                      'discount_proposal',
                      'single_session_alert'
                    )
                  ),
  title           VARCHAR(180) NOT NULL,
  message         TEXT NOT NULL,
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
  approval_status VARCHAR(16) NOT NULL DEFAULT 'info' CHECK (
                    approval_status IN ('info', 'pending', 'approved', 'rejected')
                  ),
  is_read         BOOLEAN NOT NULL DEFAULT false,
  resolved_by     UUID REFERENCES core.users(id) ON DELETE SET NULL,
  resolved_at     TIMESTAMPTZ,
  resolution_note VARCHAR(250),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_owner_notifications_scope_created
  ON warung.owner_notifications (tenant_id, outlet_id, is_read, approval_status, created_at DESC);

ALTER TABLE warung.owner_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE warung.owner_notifications FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_owner_notifications_tenant_isolation ON warung.owner_notifications;
CREATE POLICY p_owner_notifications_tenant_isolation ON warung.owner_notifications
  FOR ALL
  USING (
    tenant_id = core.current_tenant_id()
    AND (core.current_outlet_id() IS NULL OR outlet_id = core.current_outlet_id())
  )
  WITH CHECK (
    tenant_id = core.current_tenant_id()
    AND (core.current_outlet_id() IS NULL OR outlet_id = core.current_outlet_id())
  );

-- 2. Least-privilege runtime role grants
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pos_app') THEN
    GRANT SELECT, INSERT, UPDATE ON warung.owner_notifications TO pos_app;
  END IF;
END $$;
