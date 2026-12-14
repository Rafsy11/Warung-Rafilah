import { NextResponse } from 'next/server';
import { getPublicStoreBranding } from '@/lib/store-settings';

/**
 * GET /api/store-settings/public
 * Returns minimal public store identity (name & subtitle) for unauthenticated pages such as Login.
 */
export async function GET() {
  try {
    const branding = await getPublicStoreBranding();
    return NextResponse.json(branding);
  } catch (err) {
    console.error('Error fetching public store branding:', err);
    return NextResponse.json({
      store_name: 'Toko Saya',
      store_subtitle: 'Sistem Kasir & Operasional',
    });
  }
}
