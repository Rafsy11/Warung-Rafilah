import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, requireRole } from '@/lib/rbac';
import { withTenantRead } from '@/lib/transaction';
import { apiError } from '@/lib/api/response';
import { jakartaDate } from '@/lib/date';
import { logAudit, getClientIp, getUserAgent } from '@/lib/audit-logger';

/**
 * Exports a sanitized JSON snapshot of all data belonging to the owner's tenant
 * across all outlets under PostgreSQL RLS (never includes password hashes or session tokens).
 */
export async function GET(req: NextRequest) {
  const { errorResponse, userId, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;
  const roleError = requireRole(req, ['owner']);
  if (roleError) return roleError;

  try {
    // Passing empty outletId leaves core.current_outlet_id() = NULL so RLS returns
    // all outlets belonging strictly to tenantContext.tenantId while isolating all other tenants.
    const snapshot = await withTenantRead(
      { tenantId: tenantContext.tenantId, outletId: '' },
      async client => {
        const tenantRes = await client.query(
          `SELECT id, slug, name, plan_tier, status, trial_ends_at, created_at, updated_at
           FROM core.tenants
           WHERE id = $1
           LIMIT 1`,
          [tenantContext.tenantId]
        );
        const outletsRes = await client.query(
          `SELECT id, name, subtitle, address, phone, qris_nmid, receipt_footer,
                  print_mode, receipt_paper_width, auto_print_receipt,
                  split_payment_enabled, transfer_payment_enabled,
                  is_default, is_active, created_at
           FROM core.outlets
           ORDER BY is_default DESC, created_at ASC`
        );
        const staffRes = await client.query(
          `SELECT u.id, u.username, u.email, u.full_name, m.role, m.outlet_id, m.is_active, m.created_at
           FROM core.tenant_memberships m
           JOIN core.users u ON u.id = m.user_id
           ORDER BY m.created_at ASC`
        );
        const productsRes = await client.query(
          `SELECT id, outlet_id, barcode, sku, name, category, unit, cost_price, sell_price,
                  stock_qty, reorder_threshold, is_consignment, consignment_supplier_name,
                  consignment_cost_share, nearest_expiry_date, is_active, created_at, updated_at
           FROM warung.products
           ORDER BY created_at ASC`
        );
        const discountsRes = await client.query(
          `SELECT id, outlet_id, name, discount_type, value_type, discount_value,
                  product_id, min_purchase_amount, is_active, created_at
           FROM warung.discounts
           ORDER BY created_at ASC`
        );
        const sessionsRes = await client.query(
          `SELECT id, outlet_id, cashier_id, status, opened_at, closed_at,
                  starting_cash, expected_cash, actual_cash, cash_difference,
                  total_cash_sales, total_qris_sales, notes
           FROM warung.cashier_sessions
           ORDER BY opened_at DESC
           LIMIT 1000`
        );
        const salesRes = await client.query(
          `SELECT id, outlet_id, transaction_code, cashier_id, session_id, subtotal,
                  discount, total_amount, payment_method, payment_received, change_given,
                  split_cash_amount, split_qris_amount, status, created_at
           FROM warung.sales
           ORDER BY created_at DESC
           LIMIT 5000`
        );
        const saleItemsRes = await client.query(
          `SELECT id, outlet_id, sale_id, product_id, custom_name, qty, unit_price,
                  cost_price_snapshot, subtotal
           FROM warung.sale_items
           ORDER BY id DESC
           LIMIT 15000`
        );
        const stockMovementsRes = await client.query(
          `SELECT id, outlet_id, product_id, movement_type, qty_change,
                  cost_price_snapshot, reference_id, note, created_by, created_at
           FROM warung.stock_movements
           ORDER BY created_at DESC
           LIMIT 5000`
        );

        return {
          exported_at: new Date().toISOString(),
          schema_version: 'fahinex-export-v1',
          tenant: tenantRes.rows[0] ?? null,
          outlets: outletsRes.rows,
          staff: staffRes.rows,
          products: productsRes.rows,
          discounts: discountsRes.rows,
          cashier_sessions: sessionsRes.rows,
          sales: salesRes.rows,
          sale_items: saleItemsRes.rows,
          stock_movements: stockMovementsRes.rows,
        };
      }
    );

    const slug = String(snapshot.tenant?.slug || 'toko')
      .replace(/[^a-z0-9_-]+/gi, '_')
      .slice(0, 48);
    const filename = `Fahinex_Export_${slug}_${jakartaDate()}.json`;

    void logAudit({
      tenant_id: tenantContext.tenantId,
      user_id: userId,
      action: 'tenant_data_export',
      resource_type: 'tenant',
      resource_id: tenantContext.tenantId,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      status: 'success',
      metadata: {
        outlets: snapshot.outlets.length,
        products: snapshot.products.length,
        sales: snapshot.sales.length,
      },
    });

    return new NextResponse(JSON.stringify(snapshot, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    console.error('GET /api/tenant/export error:', err instanceof Error ? err.message : err);
    return apiError('internal_error', 'Gagal mengekspor data toko.', 500);
  }
}
