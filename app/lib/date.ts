/**
 * Formats a `Date` as `YYYY-MM-DD` in the `Asia/Jakarta` (WIB) timezone for
 * consistent Indonesian business-day reporting across client and server.
 *
 * @param now Date instance to format (defaults to current timestamp).
 * @returns ISO date string `YYYY-MM-DD` in `Asia/Jakarta`.
 * @example
 * jakartaDate(new Date('2026-12-17T01:00:00Z')); // '2026-12-17'
 */
export function jakartaDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  return ['year', 'month', 'day']
    .map(type => parts.find(p => p.type === type)!.value)
    .join('-');
}
