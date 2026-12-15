const ALLOWED_NEXT_PATH_PATTERN = /^\/(?:mobile|pos\/reports)(?:[/?#]|$)/;

/**
 * Resolves a safe post-login redirect target while blocking open-redirect vectors
 * (external origins, protocol-relative `//`, or non-whitelisted paths).
 *
 * @param nextParam - Raw `next` query parameter from URL search params.
 * @param isMobileViewport - Whether the current device matches compact mobile width.
 * @returns Safe relative application path (`/`, `/mobile`, or allowed target).
 * @example
 * sanitizeLoginRedirect('/pos/reports?range=7d', false); // '/pos/reports?range=7d'
 * sanitizeLoginRedirect('//evil.example', false); // '/'
 */
export function sanitizeLoginRedirect(
  nextParam: string | null | undefined,
  isMobileViewport: boolean
): string {
  const trimmed = (nextParam || '').trim();
  if (
    trimmed &&
    !trimmed.startsWith('//') &&
    !trimmed.includes('\\') &&
    ALLOWED_NEXT_PATH_PATTERN.test(trimmed)
  ) {
    return trimmed;
  }
  return isMobileViewport ? '/mobile' : '/';
}
