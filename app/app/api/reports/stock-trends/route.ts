import { NextRequest, NextResponse } from 'next/server';
import { isOwnerRole, MANAGEMENT_ROLES, requireRole, resolveTenantContext } from '@/lib/rbac';
import { withTenantRead } from '@/lib/transaction';
import { apiError } from '@/lib/api/response';
import { queryStockTrends, resolveStockTrendRange } from '@/lib/reports/stock-trends';

const MAX_RANGE_DAYS = 366;

/**
 * GET /api/reports/stock-trends?period=weekly|monthly|7days|custom&startDate=...&endDate=...&category=...&search=...
 * Returns Trending (top-selling) and Weakest (slow-moving & zero-sales dead stock) rankings.
 * Owners receive full cost/margin/dead-stock-capital metrics; Admin Toko receives quantity/revenue only.
 */
export async function GET(req: NextRequest) {
  const forbidden = requireRole(req, MANAGEMENT_ROLES);
  if (forbidden) return forbidden;

  const tenantRes = resolveTenantContext(req);
  if (!tenantRes.ok) return tenantRes.errorResponse;
  const tenantCtx = tenantRes.context;
  const userRole = req.headers.get('x-user-role');
  const includeCostMetrics = isOwnerRole(userRole);

  const sp = req.nextUrl.searchParams;
  const range = resolveStockTrendRange({
    preset: sp.get('period'),
    startDate: sp.get('startDate'),
    endDate: sp.get('endDate'),
  });

  if (range.days > MAX_RANGE_DAYS) {
    return apiError('validation_error', `Rentang laporan maksimal ${MAX_RANGE_DAYS} hari.`, 400);
  }

  const category = sp.get('category')?.trim() || null;
  const search = sp.get('search')?.trim() || null;
  const limitRaw = Number(sp.get('limit') || 50);
  const limit = Number.isFinite(limitRaw) ? Math.min(200, Math.max(5, Math.floor(limitRaw))) : 50;

  try {
    const report = await withTenantRead(tenantCtx, async client =>
      queryStockTrends(client, {
        preset: range.preset,
        startDate: range.startDate,
        endDate: range.endDate,
        category,
        search,
        limit,
        includeCostMetrics,
      })
    );

    return NextResponse.json(report);
  } catch (err) {
    console.error('GET /api/reports/stock-trends error:', err);
    return apiError('internal_error', 'Gagal memuat laporan tren & performa stok.', 500);
  }
}
