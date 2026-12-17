import { NextRequest } from 'next/server';
import { requireAuth, requireRole } from '@/lib/rbac';
import { withTenantRead } from '@/lib/transaction';
import { apiError } from '@/lib/api/response';
import { buildProductsTemplateWorkbook } from '@/lib/exports/products-workbook';
import { workbookToResponse } from '@/lib/exports/workbook-theme';

/**
 * GET /api/exports/products-template
 * Downloads a pre-formatted, validated Excel (.xlsx) template for bulk product import (owner-only).
 */
export async function GET(req: NextRequest) {
  const { errorResponse, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  try {
    const storeName = await withTenantRead(tenantContext, async client => {
      const res = await client.query<{ name: string | null }>(
        'SELECT name FROM core.outlets WHERE id = $1 LIMIT 1',
        [tenantContext.outletId]
      );
      return res.rows[0]?.name || 'Fahinex POS';
    });

    const workbook = buildProductsTemplateWorkbook(storeName);
    return await workbookToResponse(workbook, 'Template_Produk_Fahinex.xlsx');
  } catch (err) {
    console.error('GET /api/exports/products-template error:', err instanceof Error ? err.message : err);
    return apiError('internal_error', 'Gagal membuat template Excel produk.', 500);
  }
}
