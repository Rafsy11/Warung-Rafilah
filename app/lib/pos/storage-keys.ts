export type PosStorageNamespace =
  | 'pos-draft'
  | 'pos-checkout'
  | 'pos-receipt'
  | 'pos-held-carts';

export interface PosStorageScope {
  tenantId?: string | null;
  outletId?: string | null;
  userId: string;
}

const DEFAULT_SCOPE_SEGMENT = 'default';

function sanitizeSegment(value: string | null | undefined): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed || DEFAULT_SCOPE_SEGMENT;
}

/**
 * Builds a tenant- and outlet-partitioned browser storage key so shared POS devices
 * never bleed drafts, checkout journals, held carts, or receipts across stores or outlets.
 *
 * @param namespace - Logical POS storage bucket.
 * @param scope - Active tenant, outlet, and user identifiers.
 * @returns Partitioned localStorage key string.
 * @example
 * buildPosStorageKey('pos-draft', { tenantId: 't1', outletId: 'o1', userId: 'u1' })
 * // 'pos-draft:t1:o1:u1'
 */
export function buildPosStorageKey(
  namespace: PosStorageNamespace,
  scope: PosStorageScope
): string {
  const tenantSeg = sanitizeSegment(scope.tenantId);
  const outletSeg = sanitizeSegment(scope.outletId);
  const userSeg = sanitizeSegment(scope.userId);
  return `${namespace}:${tenantSeg}:${outletSeg}:${userSeg}`;
}
