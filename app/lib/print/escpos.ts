/**
 * Shared ESC/POS thermal receipt command generator used by both Web Bluetooth
 * and Tauri v2 native desktop RAW printing.
 */

import type { ReceiptData } from './receipt';
import { DEFAULT_STORE_SETTINGS, type StoreSettings } from '@/lib/store-settings-types';

const ESC = '\x1B';
const GS = '\x1D';
const DEFAULT_PAPER_WIDTH_58_COLS = 32;
const PAPER_WIDTH_80_COLS = 48;
const CASH_DRAWER_KICK_METHODS: ReadonlySet<string> = new Set(['CASH', 'SPLIT']);

/** ESC p 0 25 25 (pin 2 pulse) cash drawer kick sequence. */
export const ESC_POS_CASH_DRAWER_KICK = '\x1B\x70\x00\x19\x19';

export interface EscPosOptions {
  /** Emit RJ-11 cash drawer kick immediately after `ESC @` for CASH/SPLIT payments. */
  kickCashDrawer?: boolean;
}

function stripControlBytes(input: string | null | undefined, maxLength = 120): string {
  if (!input) return '';
  return input
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .trim()
    .slice(0, maxLength);
}

function formatRp(n: number): string {
  return `Rp ${n.toLocaleString('id-ID')}`;
}

function padLine(left: string, right: string, width = DEFAULT_PAPER_WIDTH_58_COLS): string {
  const spaceCount = Math.max(1, width - left.length - right.length);
  return left + ' '.repeat(spaceCount) + right;
}

/**
 * Generates ESC/POS thermal receipt bytes using dynamic store branding metadata.
 *
 * @param data - Typed retail receipt data.
 * @param charWidth - Optional printer character width (defaults to 48 for 80mm, 32 for 58mm).
 * @param store - Optional store settings overriding default store header/footer/paper width.
 * @param options - Optional flags such as `kickCashDrawer` for CASH/SPLIT payments.
 * @returns Encoded UTF-8 ESC/POS command buffer.
 * @example
 * generateEscPosCommands(receipt, undefined, { store_name: 'Toko Makmur', receipt_paper_width: 80 }, { kickCashDrawer: true });
 */
export function generateEscPosCommands(
  data: ReceiptData,
  charWidth?: number,
  store?: Partial<StoreSettings>,
  options?: EscPosOptions
): Uint8Array {
  const width = charWidth ?? (store?.receipt_paper_width === 80 ? PAPER_WIDTH_80_COLS : DEFAULT_PAPER_WIDTH_58_COLS);
  const storeName = stripControlBytes(store?.store_name?.trim() || DEFAULT_STORE_SETTINGS.store_name).toUpperCase();
  const storeAddr = stripControlBytes(store?.store_address?.trim() || '');
  const storePhone = stripControlBytes(store?.store_phone?.trim() || '');
  const receiptFooter = stripControlBytes(store?.receipt_footer?.trim() || DEFAULT_STORE_SETTINGS.receipt_footer, 200);
  const method = data.payment_method.toUpperCase();

  let text = '';

  // Initialize printer
  text += `${ESC}@`;

  // Kick cash drawer immediately after ESC @ only when requested for CASH/SPLIT payments
  if (options?.kickCashDrawer && CASH_DRAWER_KICK_METHODS.has(method)) {
    text += ESC_POS_CASH_DRAWER_KICK;
  }

  // Center align & Bold Title
  text += `${ESC}a\x01`;
  text += `${ESC}E\x01`;
  text += `${storeName}\n`;
  text += `${ESC}E\x00`;
  if (storeAddr) text += `${storeAddr}\n`;
  if (storePhone) text += `Telp: ${storePhone}\n`;
  text += '-'.repeat(width) + '\n';

  const ts = new Date(data.timestamp);
  const dateStr = `${ts.toLocaleDateString('id-ID')} ${ts.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`;

  if (data.offline_pending) {
    text += `${ESC}a\x01`;
    text += `${ESC}E\x01`;
    text += `[OFFLINE - MENUNGGU SINKRON]\n`;
    text += `${ESC}E\x00`;
    text += '-'.repeat(width) + '\n';
  }

  text += `${ESC}a\x00`;
  const codeMax = Math.max(12, width - 4);
  text += `No: ${stripControlBytes(data.transaction_code, codeMax)}\n`;
  text += `Waktu: ${dateStr}\n`;
  text += `Kasir: ${stripControlBytes(data.cashier, 64)}\n`;
  text += '-'.repeat(width) + '\n';

  data.items.forEach(item => {
    text += `${stripControlBytes(item.name, 120)}\n`;
    const qtyPrice = `${item.qty} x ${formatRp(item.unit_price)}`;
    const subtotal = formatRp(item.subtotal);
    text += padLine(qtyPrice, subtotal, width) + '\n';
  });

  text += '-'.repeat(width) + '\n';
  text += `${ESC}E\x01`;
  text += padLine('TOTAL', formatRp(data.total), width) + '\n';
  text += `${ESC}E\x00`;

  if (data.discount && data.discount > 0) {
    text += padLine('Hemat', formatRp(data.discount), width) + '\n';
  }

  if (method === 'SPLIT') {
    text += 'Bayar (Gabungan)\n';
    text += padLine('- Tunai', formatRp(data.split_cash_amount || 0), width) + '\n';
    text += padLine('- QRIS', formatRp(data.split_qris_amount || 0), width) + '\n';
    text += padLine('Kembali', formatRp(data.change), width) + '\n';
  } else if (method === 'TRANSFER') {
    text += padLine('Bayar (Transfer/EDC)', formatRp(data.payment_received || data.total), width) + '\n';
  } else if (method === 'QRIS') {
    const overpaid = data.change > 0 || data.payment_received > data.total;
    text += padLine('Bayar (QRIS)', overpaid ? formatRp(data.payment_received) : 'QRIS', width) + '\n';
    if (overpaid) {
      text += padLine('Kembali (Tunai)', formatRp(data.change), width) + '\n';
    }
  } else {
    text += padLine('Bayar (Tunai)', formatRp(data.payment_received), width) + '\n';
    text += padLine('Kembali', formatRp(data.change), width) + '\n';
  }

  // Footer
  text += '-'.repeat(width) + '\n';
  text += `${ESC}a\x01`;
  text += `${receiptFooter}\n\n\n\n`;
  text += `${GS}V\x00`;

  const encoder = new TextEncoder();
  return encoder.encode(text);
}
