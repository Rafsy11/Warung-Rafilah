import { createHmac, timingSafeEqual } from 'node:crypto';
import { getJwtSecret } from '@/lib/runtime-env';

const CONFIRMATION_TTL_SEC = 5 * 60; // 5 minutes

export interface AiConfirmationPayload {
  userId: string;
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

/**
 * Signs a server-authoritative confirmation token for destructive or sensitive Velo AI mutations.
 *
 * @param payload - Action metadata bound to the authenticated user and target entity.
 * @returns Compact `<base64url-payload>.<hmac-sha256>` token string valid for 5 minutes.
 * @example
 * const token = signAiConfirmationToken({ userId, action: 'DELETE_PRODUCT_EXEC', targetId: prod.id });
 */
export function signAiConfirmationToken(
  payload: Omit<AiConfirmationPayload, 'exp'>
): string {
  const fullPayload: AiConfirmationPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + CONFIRMATION_TTL_SEC,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = signEncoded(encoded);
  return `${encoded}.${sig}`;
}

/**
 * Verifies a server-issued AI confirmation token and binds it to the requesting user.
 *
 * @param token - Token echoed back by the UI confirmation dialog.
 * @param expectedUserId - Authenticated `x-user-id` of the current requester.
 * @returns Verified payload or `null` if invalid, tampered, expired, or issued for another user.
 * @example
 * const verified = verifyAiConfirmationToken(body.confirmationToken, userId);
 */
export function verifyAiConfirmationToken(
  token: string | undefined | null,
  expectedUserId: string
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
      decoded.exp < Math.floor(Date.now() / 1000) ||
      decoded.userId !== expectedUserId ||
      typeof decoded.action !== 'string' ||
      typeof decoded.targetId !== 'string'
    ) {
      return null;
    }

    return decoded;
  } catch {
    return null;
  }
}
