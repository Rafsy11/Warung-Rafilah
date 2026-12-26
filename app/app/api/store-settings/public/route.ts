import { NextResponse } from 'next/server';
import { getPublicStoreBranding } from '@/lib/store-settings';
import { enforceRateLimit } from '@/lib/rate-limiter';

/**
 * GET /api/store-settings/public
 * Returns minimal non-sensitive store branding (name, subtitle, remember_me flag)
 * for unauthenticated pages such as Login, rate-limited to curb slug enumeration.
 */
export async function GET(req?: Request) {
  if (req) {
    const rateLimited = enforceRateLimit(req, 'API_GENERAL', '/api/store-settings/public');
    if (rateLimited) return rateLimited;
  }

  try {
    const tenantSlug = req ? new URL(req.url).searchParams.get('tenant') : null;
    const branding = await getPublicStoreBranding(tenantSlug);
    return NextResponse.json({
      store_name: branding.store_name,
      store_subtitle: branding.store_subtitle,
      remember_me_enabled: branding.remember_me_enabled,
    });
  } catch (err) {
    console.error('Error fetching public store branding:', err);
    return NextResponse.json({
      store_name: 'Toko Saya',
      store_subtitle: 'Sistem Kasir & Operasional',
    });
  }
}
