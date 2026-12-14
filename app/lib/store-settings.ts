import { db } from '@/lib/db';
import {
  DEFAULT_STORE_SETTINGS,
  normalizeStoreSettings,
  type PublicStoreBranding,
  type StoreSettings,
  type StoreSettingsPatch,
} from '@/lib/store-settings-types';

const SELECT_STORE_SETTINGS_SQL = `
  SELECT
    store_name,
    store_subtitle,
    store_address,
    store_phone,
    qris_nmid,
    qris_image_data,
    receipt_footer,
    print_mode,
    auto_print_receipt,
    ppob_enabled,
    onboarding_dismissed,
    updated_at::text AS updated_at
  FROM core.store_settings
  WHERE id = 1
  LIMIT 1
`;

/**
 * Loads the active store settings from PostgreSQL with a safe fallback to defaults.
 *
 * @returns Current StoreSettings record.
 * @example
 * const settings = await getStoreSettings();
 */
export async function getStoreSettings(): Promise<StoreSettings> {
  try {
    const res = await db.query(SELECT_STORE_SETTINGS_SQL);
    if (!res.rows.length) {
      return { ...DEFAULT_STORE_SETTINGS };
    }
    return normalizeStoreSettings(res.rows[0] as Partial<StoreSettings>);
  } catch {
    return { ...DEFAULT_STORE_SETTINGS };
  }
}

/**
 * Loads minimal non-sensitive store branding for unauthenticated screens (e.g. Login).
 *
 * @returns Store name and subtitle only.
 * @example
 * const branding = await getPublicStoreBranding();
 */
export async function getPublicStoreBranding(): Promise<PublicStoreBranding> {
  const settings = await getStoreSettings();
  return {
    store_name: settings.store_name,
    store_subtitle: settings.store_subtitle,
  };
}

/**
 * Applies a validated partial update to the singleton store settings row.
 *
 * @param patch - Sanitized StoreSettingsPatch from sanitizeStoreSettingsPatch.
 * @returns Updated StoreSettings record.
 * @example
 * const updated = await updateStoreSettings({ store_name: 'Toko Makmur' });
 */
export async function updateStoreSettings(patch: StoreSettingsPatch): Promise<StoreSettings> {
  const entries = Object.entries(patch) as [keyof StoreSettingsPatch, unknown][];
  if (entries.length === 0) {
    return getStoreSettings();
  }

  // Ensure singleton row exists before updating
  await db.query('INSERT INTO core.store_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING');

  const setClauses = entries.map(([col], idx) => `${col} = $${idx + 1}`);
  const values = entries.map(([, val]) => val);

  const res = await db.query(
    `UPDATE core.store_settings
     SET ${setClauses.join(', ')}, updated_at = NOW()
     WHERE id = 1
     RETURNING
       store_name,
       store_subtitle,
       store_address,
       store_phone,
       qris_nmid,
       qris_image_data,
       receipt_footer,
       print_mode,
       auto_print_receipt,
       ppob_enabled,
       onboarding_dismissed,
       updated_at::text AS updated_at`,
    values
  );

  return normalizeStoreSettings(res.rows[0] as Partial<StoreSettings>);
}
