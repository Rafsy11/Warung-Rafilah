/**
 * Persistence helpers for the desktop Admin collapsible sidebar preference.
 * Safe in SSR environments and private browsing modes where `localStorage`
 * may be unavailable or throw SecurityError.
 */

export const ADMIN_SIDEBAR_STORAGE_KEY = 'fahinex_admin_sidebar_collapsed';

type StorageReader = Pick<Storage, 'getItem'>;
type StorageWriter = Pick<Storage, 'setItem'>;

/**
 * Reads the persisted collapsed state for the Admin sidebar.
 *
 * @param storage Optional Storage-like reader (defaults to `window.localStorage` in browser)
 * @returns `true` only when persisted value is `'1'`, otherwise `false`
 * @example readAdminSidebarCollapsed() // false on fresh install
 */
export function readAdminSidebarCollapsed(storage?: StorageReader | null): boolean {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  if (!target) return false;
  try {
    return target.getItem(ADMIN_SIDEBAR_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Persists the collapsed state for the Admin sidebar.
 *
 * @param collapsed Whether the desktop Admin sidebar is collapsed to icon-rail mode
 * @param storage Optional Storage-like writer (defaults to `window.localStorage` in browser)
 * @example writeAdminSidebarCollapsed(true)
 */
export function writeAdminSidebarCollapsed(
  collapsed: boolean,
  storage?: StorageWriter | null
): void {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  if (!target) return;
  try {
    target.setItem(ADMIN_SIDEBAR_STORAGE_KEY, collapsed ? '1' : '0');
  } catch {
    // Ignore quota or private-mode storage failures cleanly
  }
}
