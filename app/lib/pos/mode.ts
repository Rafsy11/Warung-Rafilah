/**
 * Canonical workspace modes exposed in the simplified POS UI.
 * Legacy `'agent'` mode is intentionally excluded and coerced to `'warung'`.
 */
export type PosMode = 'warung' | 'admin';

/**
 * Checks whether a raw mode string explicitly requests the retired Agent mode.
 *
 * @param raw - Raw mode value from URL query params or persisted storage.
 * @returns `true` if the raw value corresponds to `'agent'`.
 * @example
 * isAgentModeRequested('agent'); // true
 */
export function isAgentModeRequested(raw: string | null | undefined): boolean {
  return typeof raw === 'string' && raw.trim().toLowerCase() === 'agent';
}

/**
 * Sanitizes a raw POS mode value against allowed modes and the user's role.
 * Coerces `'agent'` and any unrecognized values safely to `'warung'`.
 * Grants `'admin'` only when `userRole === 'owner'`.
 *
 * @param raw - Raw mode string from query parameter or `localStorage`.
 * @param userRole - Authenticated user role (e.g. `'owner'`, `'cashier'`, `'agent_operator'`).
 * @param defaultOwnerAdmin - Whether an unset mode defaults to `'admin'` for `'owner'` accounts.
 * @returns A valid `PosMode` (`'warung'` or `'admin'`).
 * @example
 * sanitizePosMode('agent', 'cashier'); // 'warung'
 * sanitizePosMode(null, 'owner', true); // 'admin'
 */
export function sanitizePosMode(
  raw: string | null | undefined,
  userRole?: string | null,
  defaultOwnerAdmin = true
): PosMode {
  const normalized = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  const isOwner = userRole === 'owner';

  if (!normalized) {
    return isOwner && defaultOwnerAdmin ? 'admin' : 'warung';
  }

  if (normalized === 'admin') {
    return isOwner ? 'admin' : 'warung';
  }

  return 'warung';
}
