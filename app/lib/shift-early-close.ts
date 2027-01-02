/**
 * Pure early-shift-close evaluator (`QA2-01`).
 * Uses exact millisecond precision, inclusive `>=` threshold matching, and operational-day
 * anchor relative to `openedAt` so closes >12 hours before schedule or overnight shifts are handled accurately.
 */

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;
const DEFAULT_TIMEZONE_OFFSET_MIN = 420; // Asia/Jakarta (WIB, UTC+7)
const SHIFT_TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

export interface EarlyShiftCloseInput {
  openedAt: Date | string;
  closedAt?: Date | string;
  shiftClosingTime: string | null | undefined;
  minDurationMinutes?: number | null;
  thresholdMinutes?: number | null;
  /** Timezone offset east of UTC in minutes (defaults to +420 for Asia/Jakarta WIB). */
  timezoneOffsetMinutes?: number;
}

export interface EarlyShiftCloseEvaluation {
  isEarly: boolean;
  reasons: string[];
  minutesEarly: number;
  elapsedMinutes: number;
  scheduledCloseIso: string | null;
  scheduleConfigured: boolean;
}

function toTimestampMs(value: Date | string | undefined, fallbackMs: number): number {
  if (!value) return fallbackMs;
  const parsed = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : fallbackMs;
}

/**
 * Computes the scheduled closing timestamp (UTC ms) for a shift opened at `openedMs`
 * in the store's fixed timezone offset (default WIB, UTC+7).
 * If the scheduled wall-clock time is less than or equal to the opening wall-clock time,
 * the shift is treated as overnight and the target rolls to the following calendar day.
 */
function resolveScheduledCloseUtcMs(
  openedMs: number,
  closingHour: number,
  closingMinute: number,
  tzOffsetMin: number
): number {
  const offsetMs = tzOffsetMin * MS_PER_MINUTE;
  const localOpened = new Date(openedMs + offsetMs);
  const year = localOpened.getUTCFullYear();
  const month = localOpened.getUTCMonth();
  const day = localOpened.getUTCDate();
  const openedMinuteOfDay = localOpened.getUTCHours() * 60 + localOpened.getUTCMinutes();
  const closingMinuteOfDay = closingHour * 60 + closingMinute;

  let targetUtcMs = Date.UTC(year, month, day, closingHour, closingMinute, 0, 0) - offsetMs;
  // Handle overnight shifts (e.g. opened 22:00, closes 06:00 next morning)
  if (closingMinuteOfDay <= openedMinuteOfDay) {
    targetUtcMs += MS_PER_DAY;
  }
  return targetUtcMs;
}

/**
 * Evaluates whether closing a cashier shift violates scheduled closing time (`>= thresholdMinutes`
 * early) or configured minimum shift duration (`elapsedMinutes < minDurationMinutes`).
 *
 * @param input - Shift timestamps and outlet schedule policy.
 * @returns Structured early-close evaluation including human-readable Indonesian reasons.
 * @example
 * evaluateEarlyShiftClose({
 *   openedAt: '2027-01-02T01:00:00Z', // 08:00 WIB
 *   closedAt: '2027-01-02T09:30:00Z', // 16:30 WIB
 *   shiftClosingTime: '17:00',
 *   thresholdMinutes: 30,
 * }); // { isEarly: true, minutesEarly: 30, ... }
 */
export function evaluateEarlyShiftClose(
  input: EarlyShiftCloseInput
): EarlyShiftCloseEvaluation {
  const closedMs = toTimestampMs(input.closedAt, Date.now());
  const openedMs = toTimestampMs(input.openedAt, closedMs);
  const tzOffsetMin = Number.isFinite(input.timezoneOffsetMinutes)
    ? Number(input.timezoneOffsetMinutes)
    : DEFAULT_TIMEZONE_OFFSET_MIN;
  const threshold = Math.max(0, Math.floor(Number(input.thresholdMinutes ?? 30) || 0));
  const minDuration = Math.max(0, Math.floor(Number(input.minDurationMinutes ?? 0) || 0));

  const elapsedMs = Math.max(0, closedMs - openedMs);
  const elapsedMinutes = Math.floor(elapsedMs / MS_PER_MINUTE);
  const reasons: string[] = [];
  let minutesEarly = 0;
  let scheduledCloseIso: string | null = null;
  let scheduleConfigured = false;

  const trimmedTime = typeof input.shiftClosingTime === 'string' ? input.shiftClosingTime.trim() : '';
  const match = SHIFT_TIME_REGEX.exec(trimmedTime);
  if (match) {
    scheduleConfigured = true;
    const closeHour = Number(match[1]);
    const closeMin = Number(match[2]);
    const scheduledUtcMs = resolveScheduledCloseUtcMs(openedMs, closeHour, closeMin, tzOffsetMin);
    scheduledCloseIso = new Date(scheduledUtcMs).toISOString();

    const diffMs = scheduledUtcMs - closedMs;
    if (diffMs > 0) {
      // Round up fractional seconds slightly above threshold only downward via exact ms comparison:
      // 30m00s remaining -> 30 >= 30 (true); 29m59s remaining -> 29 < 30 (false).
      const fullMinutesEarly = Math.floor(diffMs / MS_PER_MINUTE);
      if (diffMs >= threshold * MS_PER_MINUTE) {
        minutesEarly = fullMinutesEarly;
        reasons.push(
          `${fullMinutesEarly} menit sebelum jadwal tutup (${trimmedTime} WIB)`
        );
      }
    }
  }

  if (minDuration > 0) {
    scheduleConfigured = true;
    if (elapsedMs < minDuration * MS_PER_MINUTE) {
      reasons.push(
        `durasi shift ${elapsedMinutes} menit (minimal ${minDuration} menit)`
      );
    }
  }

  return {
    isEarly: reasons.length > 0,
    reasons,
    minutesEarly,
    elapsedMinutes,
    scheduledCloseIso,
    scheduleConfigured,
  };
}
