const ALLOWED_NEXT_PATH_PATTERN = /^\/pos\/reports(?:[/?#]|$)/;

/**
 * Resolves a safe post-login redirect target while blocking open-redirect vectors
 * (external origins, protocol-relative `//`, or non-whitelisted paths).
 *
 * @param nextParam - Raw `next` query parameter from URL search params.
 * @returns Safe relative application path (`/` or allowed internal target).
 * @example
 * sanitizeLoginRedirect('/pos/reports?range=7d'); // '/pos/reports?range=7d'
 * sanitizeLoginRedirect('//evil.example'); // '/'
 */
export function sanitizeLoginRedirect(nextParam: string | null | undefined): string {
  const trimmed = (nextParam || '').trim();
  if (
    trimmed &&
    !trimmed.startsWith('//') &&
    !trimmed.includes('\\') &&
    ALLOWED_NEXT_PATH_PATTERN.test(trimmed)
  ) {
    return trimmed;
  }
  return '/';
}
