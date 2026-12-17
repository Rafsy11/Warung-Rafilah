const JAKARTA_TIMEZONE = 'Asia/Jakarta';
const MS_PER_MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;

export interface ActiveShiftRecord {
  opened_at: string | Date;
  starting_cash: number | string;
  total_cash_sales: number | string;
  total_qris_sales: number | string;
  full_name: string;
}

export interface ClosedShiftRecord {
  opened_at: string | Date;
  closed_at: string | Date;
  starting_cash: number | string;
  expected_cash: number | string;
  actual_cash: number | string;
  cash_difference: number | string;
  total_cash_sales: number | string;
  total_qris_sales: number | string;
  full_name: string;
  notes?: string | null;
}

function fmtIdr(value: number | string): string {
  const n = Number(value || 0);
  const abs = Math.abs(Math.round(n)).toLocaleString('id-ID');
  return n < 0 ? `-Rp ${abs}` : `Rp ${abs}`;
}

/**
 * Formats a timestamp in Indonesian WIB (`Asia/Jakarta`) showing date and exact 24-hour clock time.
 *
 * @param value - ISO string or Date object.
 * @returns Human-readable WIB date-time string, e.g. `'17 Des 2026, 21.45 WIB'`.
 * @example
 * formatWibDateTime('2026-12-17T14:45:00.000Z'); // '17 Des 2026, 21.45 WIB'
 */
export function formatWibDateTime(value: string | Date): string {
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return '-';
  const datePart = dt.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: JAKARTA_TIMEZONE,
  });
  const timePart = dt.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: JAKARTA_TIMEZONE,
  });
  return `${datePart}, ${timePart} WIB`;
}

/**
 * Formats a duration in minutes as a compact Indonesian string (`Xj Ym`).
 *
 * @param start - Start timestamp.
 * @param end - End timestamp.
 * @returns Formatted duration label.
 * @example
 * formatShiftDuration('2026-12-17T08:00:00Z', '2026-12-17T16:30:00Z'); // '8j 30m'
 */
export function formatShiftDuration(start: string | Date, end: string | Date): string {
  const startMs = new Date(start).getTime();
  const endMs = new Date(end).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return '-';
  const totalMin = Math.max(0, Math.floor((endMs - startMs) / MS_PER_MINUTE));
  const hours = Math.floor(totalMin / MINUTES_PER_HOUR);
  const minutes = totalMin % MINUTES_PER_HOUR;
  return `${hours}j ${minutes}m`;
}

/**
 * Detects whether the user prompt asks specifically about closing time or previous/last closed shift.
 *
 * @param prompt - Raw user chat message.
 * @returns `true` if the question prioritizes closed shift timestamp/history.
 * @example
 * isClosedShiftQuestion('jam tutup shift terakhir jam berapa?'); // true
 */
export function isClosedShiftQuestion(prompt: string): boolean {
  return /\b(tutup|ditutup|berakhir|selesai|terakhir|sebelumnya|kemarin|riwayat|closing|jam tutup)\b/i.test(
    prompt
  );
}

/**
 * Builds an accurate Velo AI reply for shift/session questions, including exact WIB opening and
 * closing timestamps for both active and most recently closed shifts.
 *
 * @param params - Active shift, last closed shift, user prompt, and optional reference `now`.
 * @returns Formatted markdown reply for Velo AI.
 * @example
 * formatSessionInquiryReply({ activeSession: null, lastClosedSession, prompt: 'jam tutup shift terakhir?' });
 */
export function formatSessionInquiryReply(params: {
  activeSession: ActiveShiftRecord | null;
  lastClosedSession: ClosedShiftRecord | null;
  prompt: string;
  now?: Date;
}): string {
  const { activeSession, lastClosedSession, prompt, now = new Date() } = params;
  const asksClosed = isClosedShiftQuestion(prompt);

  if (!activeSession && !lastClosedSession) {
    return 'Belum ada riwayat sesi kasir (shift) yang tercatat di cabang ini.';
  }

  const formatClosedBlock = (s: ClosedShiftRecord): string => {
    const closedAtLabel = formatWibDateTime(s.closed_at);
    const openedAtLabel = formatWibDateTime(s.opened_at);
    const durationLabel = formatShiftDuration(s.opened_at, s.closed_at);
    const diff = Number(s.cash_difference || 0);
    const diffLabel = diff === 0 ? 'Pas (Rp 0)' : `${diff > 0 ? '+' : ''}${fmtIdr(diff)}`;
    return [
      '*Shift Terakhir Ditutup*',
      '',
      `• Jam Tutup: *${closedAtLabel}*`,
      `• Jam Buka: *${openedAtLabel}* (Durasi: *${durationLabel}*)`,
      `• Kasir: *${s.full_name}*`,
      `• Omset Tunai: *${fmtIdr(s.total_cash_sales)}* · QRIS: *${fmtIdr(s.total_qris_sales)}*`,
      `• Kas Aktual: *${fmtIdr(s.actual_cash)}* (Selisih: *${diffLabel}*)`,
    ].join('\n');
  };

  const formatActiveBlock = (s: ActiveShiftRecord): string => {
    const openedAtLabel = formatWibDateTime(s.opened_at);
    const durationLabel = formatShiftDuration(s.opened_at, now);
    return [
      '*Sesi Kasir Aktif*',
      '',
      `• Kasir: *${s.full_name}*`,
      `• Buka: *${openedAtLabel}* (Durasi berjalan: *${durationLabel}*)`,
      `• Modal Awal: *${fmtIdr(s.starting_cash)}*`,
      `• Omset Cash: *${fmtIdr(s.total_cash_sales)}*`,
      `• Omset QRIS: *${fmtIdr(s.total_qris_sales)}*`,
    ].join('\n');
  };

  if (asksClosed) {
    if (!lastClosedSession) {
      return `Belum ada shift yang pernah ditutup di cabang ini.\n\n${activeSession ? formatActiveBlock(activeSession) : ''}`.trim();
    }
    const closedText = formatClosedBlock(lastClosedSession);
    if (activeSession) {
      return `${closedText}\n\n_Catatan: Saat ini ada shift baru yang sedang berjalan sejak *${formatWibDateTime(activeSession.opened_at)}* oleh *${activeSession.full_name}*._`;
    }
    return closedText;
  }

  if (activeSession) {
    const activeText = formatActiveBlock(activeSession);
    if (lastClosedSession) {
      return `${activeText}\n\n_Shift sebelumnya ditutup pada *${formatWibDateTime(lastClosedSession.closed_at)}* (${lastClosedSession.full_name})._`;
    }
    return activeText;
  }

  return `Tidak ada sesi kasir yang sedang buka saat ini.\n\n${formatClosedBlock(lastClosedSession as ClosedShiftRecord)}`;
}
