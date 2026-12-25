/**
 * Pure Loyalty Stamp CRM, Operational Expense (OPEX) category metadata,
 * and 1-click WhatsApp (`wa.me`) digital receipt helpers.
 */

import type { WarungReceiptData } from '@/lib/print/receipt';

export const MIN_PHONE_DIGITS = 9;
export const MAX_PHONE_DIGITS = 15;
export const MAX_WHATSAPP_RECEIPT_ITEMS = 18;
export const MAX_WHATSAPP_URL_LENGTH = 1900;
export const LOYALTY_SETTINGS_EVENT = 'fahinex-loyalty-settings-updated';
export const LOYALTY_SETTINGS_STORAGE_KEY = 'fahinex-loyalty-settings-updated';

export interface LoyaltyProgramConfig {
  enabled: boolean;
  program_name: string;
  stamps_target: number;
  min_spend_per_stamp: number;
  reward_discount_amount: number;
  earn_on_redemption: boolean;
}

export const DEFAULT_LOYALTY_PROGRAM: LoyaltyProgramConfig = {
  enabled: true,
  program_name: 'Kartu Stempel Member',
  stamps_target: 10,
  min_spend_per_stamp: 10_000,
  reward_discount_amount: 5_000,
  earn_on_redemption: false,
};

export interface LoyaltyCustomerRecord {
  id: string;
  name: string;
  phone: string | null;
  phone_normalized: string | null;
  stamp_balance: number;
  lifetime_stamps: number;
  total_visits: number;
  last_visit_at: string | null;
  created_at?: string;
}

export const OPEX_CATEGORIES = [
  { id: 'listrik_air', label: 'Listrik & Air' },
  { id: 'sewa', label: 'Sewa Tempat' },
  { id: 'gaji', label: 'Gaji & Uang Makan Staf' },
  { id: 'kemasan', label: 'Kemasan & Kantong' },
  { id: 'internet_telekom', label: 'Internet & Pulsa Toko' },
  { id: 'transportasi', label: 'Bensin & Pengiriman' },
  { id: 'perawatan', label: 'Perawatan & Kebersihan' },
  { id: 'lainnya', label: 'Biaya Operasional Lainnya' },
] as const;

export type OpexCategoryId = (typeof OPEX_CATEGORIES)[number]['id'];

export const OPEX_CATEGORY_LABEL_MAP: Record<string, string> = Object.fromEntries(
  OPEX_CATEGORIES.map(c => [c.id, c.label])
);

export function formatOpexCategoryLabel(category: string): string {
  return OPEX_CATEGORY_LABEL_MAP[category] ?? category;
}

/**
 * Normalizes an Indonesian phone number to bare E.164 digits (`628...`) compatible with `https://wa.me/`.
 * Returns `null` when the input cannot form a valid 9–15 digit phone number.
 *
 * @param raw - Raw user phone input (e.g. `0812-3456-7890`, `+62 812 3456 7890`, `81234567890`).
 * @returns Normalized E.164 digits without `+`, spaces, or dashes; or `null` if invalid.
 * @example
 * normalizeIndonesianPhone('0812-3456-7890'); // '6281234567890'
 */
export function normalizeIndonesianPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = raw.replace(/\D+/g, '');
  if (!digits) return null;

  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  } else if (digits.startsWith('8')) {
    digits = `62${digits}`;
  }

  if (digits.length < MIN_PHONE_DIGITS || digits.length > MAX_PHONE_DIGITS) {
    return null;
  }
  return digits;
}

/**
 * Formats normalized or raw phone numbers cleanly for cashier display (e.g. `0812-3456-7890`).
 *
 * @param phone - Stored phone number.
 * @returns Readable local Indonesian phone format.
 * @example
 * formatPhoneDisplay('6281234567890'); // '0812-3456-7890'
 */
export function formatPhoneDisplay(phone: string | null | undefined): string {
  if (!phone) return '-';
  const norm = normalizeIndonesianPhone(phone);
  if (!norm) return phone.trim();
  const local = norm.startsWith('62') ? `0${norm.slice(2)}` : norm;
  if (local.length >= 10) {
    return `${local.slice(0, 4)}-${local.slice(4, 8)}-${local.slice(8)}`;
  }
  return local;
}

export interface LoyaltySaleEvaluation {
  canRedeem: boolean;
  stampsRedeemed: number;
  rewardDiscount: number;
  stampsEarned: number;
  nextStampBalance: number;
  shortfallForStamp: number;
}

/**
 * Deterministically evaluates loyalty stamp earn/redeem rules for a checkout cart.
 * Shared between POS PaymentPanel preview and POST /api/sales server enforcement.
 *
 * @param params - Active loyalty config, customer current stamp balance, pre-reward subtotal after manual discount, and redeem flag.
 * @returns Exact stamps redeemed, clamped reward discount, stamps earned, and resulting stamp balance.
 * @example
 * computeLoyaltySaleEffect({ program: DEFAULT_LOYALTY_PROGRAM, currentBalance: 10, netBeforeReward: 25000, redeemRequested: true });
 */
export function computeLoyaltySaleEffect(params: {
  program: LoyaltyProgramConfig;
  currentBalance: number;
  netBeforeReward: number;
  redeemRequested: boolean;
}): LoyaltySaleEvaluation {
  const { program, currentBalance, netBeforeReward, redeemRequested } = params;
  const safeBalance = Math.max(0, Math.floor(currentBalance));
  const safeNet = Math.max(0, Math.round(netBeforeReward * 100) / 100);

  if (!program.enabled) {
    return {
      canRedeem: false,
      stampsRedeemed: 0,
      rewardDiscount: 0,
      stampsEarned: 0,
      nextStampBalance: safeBalance,
      shortfallForStamp: 0,
    };
  }

  const canRedeem = safeBalance >= program.stamps_target && safeNet > 0;
  const shouldRedeem = Boolean(redeemRequested && canRedeem);
  const stampsRedeemed = shouldRedeem ? program.stamps_target : 0;
  const rewardDiscount = shouldRedeem
    ? Math.round(Math.min(safeNet, Math.max(0, program.reward_discount_amount)) * 100) / 100
    : 0;

  const finalNet = Math.max(0, Math.round((safeNet - rewardDiscount) * 100) / 100);
  const eligibleToEarn = !shouldRedeem || program.earn_on_redemption;
  const meetsMinSpend = finalNet >= program.min_spend_per_stamp;
  const stampsEarned = eligibleToEarn && finalNet > 0 && meetsMinSpend ? 1 : 0;
  const shortfallForStamp =
    eligibleToEarn && !meetsMinSpend && program.min_spend_per_stamp > 0
      ? Math.max(0, Math.ceil(program.min_spend_per_stamp - finalNet))
      : 0;

  const nextStampBalance = Math.max(0, safeBalance - stampsRedeemed + stampsEarned);

  return {
    canRedeem,
    stampsRedeemed,
    rewardDiscount,
    stampsEarned,
    nextStampBalance,
    shortfallForStamp,
  };
}

function fmtIdr(val: number): string {
  return `Rp ${Math.round(val || 0).toLocaleString('id-ID')}`;
}

function formatPaymentLabel(method: string): string {
  switch (method.toUpperCase()) {
    case 'CASH':
      return 'Tunai';
    case 'QRIS':
      return 'QRIS';
    case 'TRANSFER':
      return 'Transfer / EDC';
    case 'SPLIT':
      return 'Gabungan (Tunai + QRIS)';
    default:
      return method;
  }
}

/**
 * Formats a concise, enterprise-grade plain-text / WhatsApp Markdown digital receipt.
 * Automatically summarizes overflow items for very large carts so `wa.me` URLs stay within browser limits.
 *
 * @param receipt - Completed or offline-queued retail receipt payload.
 * @param store - Store identity (`store_name`, `store_address`, `receipt_footer`).
 * @returns WhatsApp-ready formatted receipt text.
 * @example
 * const msg = buildWhatsAppReceiptText(receipt, { store_name: 'Toko Sejahtera' });
 */
export function buildWhatsAppReceiptText(
  receipt: WarungReceiptData,
  store?: { store_name?: string; store_address?: string; receipt_footer?: string }
): string {
  const storeName = (store?.store_name || 'Fahinex Store').trim();
  const ts = new Date(receipt.timestamp);
  const dateStr = ts.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  });
  const timeStr = ts.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  });

  const lines: string[] = [];
  lines.push(`*${storeName.toUpperCase()}*`);
  if (store?.store_address?.trim()) {
    lines.push(store.store_address.trim());
  }
  lines.push('------------------------');
  lines.push(`No: ${receipt.transaction_code}`);
  lines.push(`Tgl: ${dateStr} ${timeStr} WIB`);
  lines.push(`Kasir: ${receipt.cashier}`);
  if (receipt.customer_name) {
    lines.push(`Member: ${receipt.customer_name}`);
  }
  if (receipt.offline_pending) {
    lines.push('_[OFFLINE - MENUNGGU SINKRONISASI]_');
  }
  lines.push('------------------------');

  const items = receipt.items || [];
  if (items.length <= MAX_WHATSAPP_RECEIPT_ITEMS) {
    for (const item of items) {
      lines.push(`${item.qty}x ${item.name} — ${fmtIdr(item.subtotal)}`);
    }
  } else {
    const headCount = MAX_WHATSAPP_RECEIPT_ITEMS - 2;
    for (const item of items.slice(0, headCount)) {
      lines.push(`${item.qty}x ${item.name} — ${fmtIdr(item.subtotal)}`);
    }
    const omittedCount = items.length - headCount;
    lines.push(`... (+${omittedCount} item lainnya)`);
  }

  lines.push('------------------------');
  const totalDiscount = (receipt.discount || 0) + (receipt.loyalty_reward_discount || 0);
  if (totalDiscount > 0) {
    lines.push(`Subtotal: ${fmtIdr(receipt.total + totalDiscount)}`);
    if (receipt.discount && receipt.discount > 0) {
      lines.push(`Diskon: -${fmtIdr(receipt.discount)}`);
    }
    if (receipt.loyalty_reward_discount && receipt.loyalty_reward_discount > 0) {
      lines.push(`Reward Stempel: -${fmtIdr(receipt.loyalty_reward_discount)}`);
    }
  }
  lines.push(`*TOTAL: ${fmtIdr(receipt.total)}*`);
  lines.push(`Bayar (${formatPaymentLabel(receipt.payment_method)}): ${fmtIdr(receipt.payment_received || receipt.total)}`);
  if (receipt.change > 0) {
    lines.push(`Kembali: ${fmtIdr(receipt.change)}`);
  }

  if (typeof receipt.loyalty_stamp_balance === 'number' && typeof receipt.loyalty_stamps_target === 'number') {
    const bal = receipt.loyalty_stamp_balance;
    const target = receipt.loyalty_stamps_target;
    const remaining = Math.max(0, target - bal);
    lines.push('------------------------');
    if (remaining === 0) {
      lines.push(`Stempel Member: *${bal}/${target}* — Siap tukar hadiah di kunjungan berikutnya!`);
    } else {
      lines.push(`Stempel Member: *${bal}/${target}* (${remaining} lagi dapat hadiah)`);
    }
  }

  const footer = store?.receipt_footer?.trim();
  if (footer) {
    lines.push('');
    lines.push(footer);
  }

  return lines.join('\n');
}

/**
 * Builds an HTTPS `wa.me` deep link with strictly E.164 normalized Indonesian digits and full URL encoding.
 *
 * @param rawPhone - Target customer WhatsApp phone number.
 * @param receiptText - Pre-formatted receipt body.
 * @returns `{ ok: true, url, normalizedPhone, truncated }` or `{ ok: false, error }`.
 * @example
 * buildWhatsAppShareUrl('081234567890', 'Halo!');
 */
export function buildWhatsAppShareUrl(
  rawPhone: string,
  receiptText: string
):
  | { ok: true; url: string; normalizedPhone: string; truncated: boolean }
  | { ok: false; error: string } {
  const normalizedPhone = normalizeIndonesianPhone(rawPhone);
  if (!normalizedPhone) {
    return {
      ok: false,
      error: 'Nomor WhatsApp tidak valid. Masukkan 9–15 digit (contoh: 081234567890).',
    };
  }

  const base = `https://wa.me/${normalizedPhone}?text=`;
  let encoded = encodeURIComponent(receiptText);
  let truncated = false;

  if (base.length + encoded.length > MAX_WHATSAPP_URL_LENGTH) {
    truncated = true;
    const suffix = '\n...(struk diringkas)';
    let candidate = receiptText;
    while (candidate.length > 80 && base.length + encodeURIComponent(candidate + suffix).length > MAX_WHATSAPP_URL_LENGTH) {
      candidate = candidate.slice(0, Math.floor(candidate.length * 0.85));
    }
    encoded = encodeURIComponent(candidate.trimEnd() + suffix);
  }

  return {
    ok: true,
    url: `${base}${encoded}`,
    normalizedPhone,
    truncated,
  };
}
