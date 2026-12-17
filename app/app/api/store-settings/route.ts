import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, requireRole } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { getStoreSettings, updateStoreSettings } from '@/lib/store-settings';
import { sanitizeStoreSettingsPatch } from '@/lib/store-settings-types';
import { getClientIp, getUserAgent, logAudit } from '@/lib/audit-logger';

/**
 * GET /api/store-settings
 * Returns dynamic store/outlet profile & feature settings scoped to the active tenant/outlet.
 */
export async function GET(req: NextRequest) {
  const { errorResponse, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  try {
    const settings = await getStoreSettings(tenantContext);
    return NextResponse.json(settings);
  } catch (err) {
    console.error('Error fetching store settings:', err);
    return NextResponse.json({ error: 'Gagal memuat pengaturan toko.' }, { status: 500 });
  }
}

/**
 * PATCH /api/store-settings
 * Updates store/outlet profile & feature flags (owner only).
 */
export async function PATCH(req: NextRequest) {
  const { errorResponse, userId, tenantContext } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/store-settings');
  if (rateLimited) return rateLimited;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Format JSON tidak valid.' }, { status: 400 });
  }

  const validation = sanitizeStoreSettingsPatch(body);
  if (!validation.valid) {
    return NextResponse.json({ error: validation.error || 'Input tidak valid.' }, { status: 400 });
  }

  try {
    const updated = await updateStoreSettings(validation.patch, tenantContext);

    await logAudit({
      tenant_id: tenantContext.tenantId,
      user_id: userId,
      action: 'store_settings_update',
      resource_type: 'store_settings',
      resource_id: tenantContext.outletId,
      ip_address: getClientIp(req),
      user_agent: getUserAgent(req),
      metadata: { updated_fields: Object.keys(validation.patch) },
      status: 'success',
    });

    return NextResponse.json(updated);
  } catch (err) {
    console.error('Error updating store settings:', err);
    return NextResponse.json({ error: 'Gagal menyimpan pengaturan toko.' }, { status: 500 });
  }
}
