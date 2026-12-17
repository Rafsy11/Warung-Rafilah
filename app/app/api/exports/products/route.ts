import { NextRequest } from 'next/server';
import { requireAuth, requireRole } from '@/lib/rbac';
import { withTenantRead } from '@/lib/transaction';
import { apiError } from '@/lib/api/response';
import { jakartaDate } from '@/lib/date';
import { slugifyStoreName } from '@/lib/store-settings-types';
import {
  buildProductsCatalogWorkbook,
  type ExportProductRecord,
} from '@/lib/exports/products-workbook';
import { workbookToResponse } from '@/lib/exports/workbook-theme';

const MAX_EXPORT_PRODUCTS = 5000;

/**
 * GET /api/exports/products
 * Exports the active outlet's full product catalog (RLS-enforced, owner-only)
 * as a styled, multi-sheet Excel (.xlsx) workbook.
 */
export async function GET(req: NextRequest) {
  const { errorResponse, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  try {
    const { storeName, outletName, products } = await withTenantRead(tenantContext, async client => {
      const metaRes = await client.query<{ tenant_name: string | null; outlet_name: string | null }>(
        `SELECT t.name AS tenant_name, o.name AS outlet_name
         FROM core.outlets o
         JOIN core.tenants t ON t.id = o.tenant_id
         WHERE o.id = $1
         LIMIT 1`,
        [tenantContext.outletId]
      );

      const prodRes = await client.query<ExportProductRecord>(
        `SELECT barcode, name, category, unit, cost_price, sell_price,
                stock_qty, reorder_threshold, nearest_expiry_date
         FROM warung.products
         WHERE is_active = true
         ORDER BY LOWER(COALESCE(category, 'Lainnya')) ASC, LOWER(name) ASC
         LIMIT $1`,
        [MAX_EXPORT_PRODUCTS]
      );

      const resolvedOutlet = metaRes.rows[0]?.outlet_name || 'Toko Saya';
      const resolvedStore = resolvedOutlet || metaRes.rows[0]?.tenant_name || 'Fahinex POS';
      return {
        storeName: resolvedStore,
        outletName: resolvedOutlet,
        products: prodRes.rows,
      };
    });

    const workbook = buildProductsCatalogWorkbook({ storeName, outletName }, products);
    const filename = `Katalog_Produk_${slugifyStoreName(storeName)}_${jakartaDate()}.xlsx`;
    return await workbookToResponse(workbook, filename);
  } catch (err) {
    console.error('GET /api/exports/products error:', err instanceof Error ? err.message : err);
    return apiError('internal_error', 'Gagal membuat file Excel katalog produk.', 500);
  }
}
