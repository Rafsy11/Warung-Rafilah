import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { getJwtSecret } from '@/lib/runtime-env';

const CONFIRMATION_TTL_SEC = 5 * 60; // 5 minutes
const MAX_CONSUMED_TOKENS = 10_000;
const consumedTokens = new Map<string, number>();

export interface AiConfirmationPayload {
  jti: string;
  userId: string;
  tenantId?: string;
  outletId?: string;
  action: string;
  targetId: string;
  quantity?: number;
  movementType?: string;
  productName?: string;
  extra?: Record<string, unknown>;
  exp: number;
}

function getSigningKey(): string {
  return `ai-confirm:${getJwtSecret()}`;
}

function signEncoded(encodedPayload: string): string {
  return createHmac('sha256', getSigningKey())
    .update(encodedPayload)
    .digest('base64url');
}

function pruneConsumedTokens(nowSec: number): void {
  for (const [key, exp] of consumedTokens.entries()) {
    if (exp < nowSec) {
      consumedTokens.delete(key);
    }
  }
  while (consumedTokens.size >= MAX_CONSUMED_TOKENS) {
    const oldest = consumedTokens.keys().next().value;
    if (oldest === undefined) break;
    consumedTokens.delete(oldest);
  }
}

/**
 * Marks an AI confirmation token's `jti` as used to prevent replay within its 5-minute TTL.
 *
 * @param jti - Unique token identifier from the verified payload.
 * @param exp - Token expiry unix timestamp in seconds.
 * @returns `true` if successfully consumed for the first time, `false` if already used (replay).
 * @example
 * if (!consumeAiConfirmationToken(verified.jti, verified.exp)) return apiError('invalid_confirmation', 'Token sudah digunakan.', 403);
 */
export function consumeAiConfirmationToken(jti: string, exp: number): boolean {
  const nowSec = Math.floor(Date.now() / 1000);
  if (!jti || consumedTokens.has(jti)) {
    return false;
  }
  if (consumedTokens.size >= MAX_CONSUMED_TOKENS) {
    pruneConsumedTokens(nowSec);
  }
  consumedTokens.set(jti, exp);
  return true;
}

/**
 * Signs a server-authoritative, single-use confirmation token for sensitive Velo AI mutations,
 * bound to the authenticated user, tenant, and outlet.
 *
 * @param payload - Action metadata bound to the authenticated actor and target entity.
 * @returns Compact `<base64url-payload>.<hmac-sha256>` token string valid for 5 minutes.
 * @example
 * const token = signAiConfirmationToken({ userId, tenantId, outletId, action: 'DELETE_PRODUCT_EXEC', targetId: prod.id });
 */
export function signAiConfirmationToken(
  payload: Omit<AiConfirmationPayload, 'exp' | 'jti'>
): string {
  const fullPayload: AiConfirmationPayload = {
    ...payload,
    jti: randomUUID(),
    exp: Math.floor(Date.now() / 1000) + CONFIRMATION_TTL_SEC,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = signEncoded(encoded);
  return `${encoded}.${sig}`;
}

/**
 * Verifies a server-issued AI confirmation token and binds it to the requesting user
 * (and tenant/outlet scope when supplied).
 *
 * @param token - Token echoed back by the UI confirmation dialog.
 * @param expectedUserId - Authenticated `x-user-id` of the current requester.
 * @param expectedScope - Optional `{ tenantId, outletId }` scope to prevent cross-branch replay.
 * @returns Verified payload or `null` if invalid, tampered, expired, or mismatched.
 * @example
 * const verified = verifyAiConfirmationToken(body.confirmationToken, userId, { tenantId, outletId });
 */
export function verifyAiConfirmationToken(
  token: string | undefined | null,
  expectedUserId: string,
  expectedScope?: { tenantId?: string; outletId?: string }
): AiConfirmationPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  const expectedSig = signEncoded(encoded);
  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as AiConfirmationPayload;

    if (
      !decoded ||
      typeof decoded.exp !== 'number' ||
      typeof decoded.jti !== 'string' ||
      decoded.jti.length === 0 ||
      decoded.exp < Math.floor(Date.now() / 1000) ||
      decoded.userId !== expectedUserId ||
      typeof decoded.action !== 'string' ||
      typeof decoded.targetId !== 'string'
    ) {
      return null;
    }

    if (expectedScope?.tenantId && decoded.tenantId !== expectedScope.tenantId) {
      return null;
    }
    if (expectedScope?.outletId && decoded.outletId !== expectedScope.outletId) {
      return null;
    }

    return decoded;
  } catch {
    return null;
  }
}
