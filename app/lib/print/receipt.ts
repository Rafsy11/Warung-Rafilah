/**
 * Universal receipt printing router supporting Browser Print/PDF (58mm/80mm thermal),
 * Web Bluetooth ESC/POS, and Server CUPS thermal printers.
 */

import {
  DEFAULT_STORE_SETTINGS,
  type ReceiptPaperWidth,
  type StoreSettings,
} from '@/lib/store-settings-types';
import type { EffectivePrintSettings } from '@/lib/device/device-preferences';
import {
  isTauriDesktop,
  openCashDrawerNative,
  printRawEscPosNative,
  type NativePrinterOverride,
} from '@/lib/desktop/tauri-bridge';
import { printViaBluetooth } from '@/lib/print/bluetooth';
import { generateEscPosCommands } from '@/lib/print/escpos';

const PAPER_WIDTH_58_COLS = 32;
const PAPER_WIDTH_80_COLS = 48;

export interface WarungReceiptData {
  type: 'warung';
  transaction_code: string;
  cashier: string;
  items: { name: string; qty: number; unit_price: number; subtotal: number }[];
  total: number;
  discount?: number;
  payment_method: 'CASH' | 'QRIS' | 'TRANSFER' | 'SPLIT';
  payment_received: number;
  split_cash_amount?: number;
  split_qris_amount?: number;
  change: number;
  timestamp: Date | string;
  offline_pending?: boolean;
  customer_id?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  loyalty_reward_discount?: number;
  loyalty_stamps_earned?: number;
  loyalty_stamps_redeemed?: number;
  loyalty_stamp_balance?: number;
  loyalty_stamps_target?: number;
}

export type ReceiptData = WarungReceiptData;

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function fmtRp(n: number): string {
  return `Rp ${Math.round(n || 0).toLocaleString('id-ID')}`;
}

/**
 * Generates sanitized, print-ready 58mm or 80mm thermal / PDF HTML for browser printing.
 *
 * @param data - Retail receipt payload.
 * @param store - Optional store settings for dynamic header, footer, and paper width.
 * @returns Complete HTML document string safe for iframe printing.
 * @example
 * const html = buildPrintableReceiptHtml(receipt, storeSettings);
 */
export function buildPrintableReceiptHtml(
  data: ReceiptData,
  store?: Partial<StoreSettings>
): string {
  const storeName = escapeHtml(store?.store_name?.trim() || DEFAULT_STORE_SETTINGS.store_name);
  const storeAddr = store?.store_address?.trim() ? escapeHtml(store.store_address.trim()) : '';
  const storePhone = store?.store_phone?.trim() ? escapeHtml(store.store_phone.trim()) : '';
  const footer = escapeHtml(store?.receipt_footer?.trim() || DEFAULT_STORE_SETTINGS.receipt_footer);
  const paperWidth: ReceiptPaperWidth = store?.receipt_paper_width === 80 ? 80 : 58;
  const bodyWidthMm = paperWidth === 80 ? 74 : 54;
  const baseFontSizePx = paperWidth === 80 ? 12 : 11;

  const ts = new Date(data.timestamp);
  const dateStr = ts.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
  const timeStr = ts.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

  let bodyRows = '';

  if (data.type === 'warung') {
    const itemsHtml = data.items
      .map(item => `
        <div class="item">
          <div class="item-name">${escapeHtml(item.name)}</div>
          <div class="row">
            <span>${item.qty} x ${item.unit_price.toLocaleString('id-ID')}</span>
            <span>${item.subtotal.toLocaleString('id-ID')}</span>
          </div>
        </div>
      `)
      .join('');

    const totalDiscount = (data.discount || 0) + (data.loyalty_reward_discount || 0);
    const discountHtml =
      totalDiscount > 0
        ? `<div class="row"><span>Subtotal</span><span>${fmtRp(data.total + totalDiscount)}</span></div>
           ${data.discount && data.discount > 0 ? `<div class="row"><span>Diskon</span><span>-${fmtRp(data.discount)}</span></div>` : ''}
           ${data.loyalty_reward_discount && data.loyalty_reward_discount > 0 ? `<div class="row"><span>Reward Stempel</span><span>-${fmtRp(data.loyalty_reward_discount)}</span></div>` : ''}`
        : '';

    const method = data.payment_method.toUpperCase();
    let paymentHtml = '';
    if (method === 'SPLIT') {
      paymentHtml = `
        <div class="row"><span>Bayar (Gabungan)</span><span></span></div>
        <div class="row"><span>- Tunai</span><span>${fmtRp(data.split_cash_amount || 0)}</span></div>
        <div class="row"><span>- QRIS</span><span>${fmtRp(data.split_qris_amount || 0)}</span></div>
        <div class="row"><span>Kembali</span><span>${fmtRp(data.change)}</span></div>
      `;
    } else if (method === 'TRANSFER') {
      paymentHtml = `
        <div class="row"><span>Bayar (Transfer/EDC)</span><span>${fmtRp(data.payment_received || data.total)}</span></div>
      `;
    } else if (method === 'QRIS') {
      const overpaid = data.change > 0 || data.payment_received > data.total;
      paymentHtml = `
        <div class="row"><span>Bayar (QRIS)</span><span>${overpaid ? fmtRp(data.payment_received) : 'QRIS'}</span></div>
        ${overpaid ? `<div class="row"><span>Kembali (Tunai)</span><span>${fmtRp(data.change)}</span></div>` : ''}
      `;
    } else {
      paymentHtml = `
        <div class="row"><span>Bayar (Tunai)</span><span>${fmtRp(data.payment_received)}</span></div>
        <div class="row"><span>Kembali</span><span>${fmtRp(data.change)}</span></div>
      `;
    }

    const offlineBannerHtml = data.offline_pending
      ? `<div class="offline-banner">[OFFLINE - MENUNGGU SINKRONISASI]</div>`
      : '';

    const memberMetaHtml = data.customer_name
      ? `<div class="row"><span>Member</span><span class="meta-val">${escapeHtml(data.customer_name)}</span></div>`
      : '';

    const loyaltyFooterHtml =
      typeof data.loyalty_stamp_balance === 'number' && typeof data.loyalty_stamps_target === 'number'
        ? `<hr /><div class="row"><span>Stempel Member</span><span class="bold">${data.loyalty_stamp_balance}/${data.loyalty_stamps_target}</span></div>`
        : '';

    bodyRows = `
      ${offlineBannerHtml}
      <div class="meta">
        <div class="row"><span>Tgl</span><span class="nowrap">${escapeHtml(dateStr)} ${escapeHtml(timeStr)}</span></div>
        <div class="row"><span>Kasir</span><span class="meta-val">${escapeHtml(data.cashier)}</span></div>
        <div class="row"><span>No</span><span class="meta-code">${escapeHtml(data.transaction_code)}</span></div>
        ${memberMetaHtml}
      </div>
      <hr />
      <div class="items">${itemsHtml}</div>
      <hr />
      ${discountHtml}
      <div class="row total"><span>TOTAL</span><span>${fmtRp(data.total)}</span></div>
      <hr />
      ${paymentHtml}
      ${loyaltyFooterHtml}
    `;
  }

  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>Struk ${escapeHtml(data.transaction_code)}</title>
  <style>
    @page { size: ${paperWidth}mm auto; margin: 2mm; }
    * { box-sizing: border-box; }
    body {
      width: ${bodyWidthMm}mm;
      margin: 0 auto;
      padding: 4px 2px;
      font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: ${baseFontSizePx}px;
      line-height: 1.35;
      color: #000;
      background: #fff;
    }
    .center { text-align: center; }
    .bold { font-weight: 700; }
    .store-name { font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.02em; }
    .sub { font-size: 10px; }
    hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
    .row { display: flex; justify-content: space-between; align-items: baseline; gap: 6px; }
    .nowrap { white-space: nowrap; }
    .meta-val { text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .meta-code { white-space: nowrap; font-size: ${data.transaction_code.length > 20 ? 9 : baseFontSizePx}px; letter-spacing: -0.02em; }
    .offline-banner { text-align: center; font-weight: 800; font-size: 10px; border: 1px dashed #000; padding: 3px 4px; margin-bottom: 6px; }
    .item { margin-bottom: 4px; }
    .item-name { font-weight: 600; word-break: break-word; }
    .total { font-size: 12px; font-weight: 800; margin: 2px 0; }
    .footer { margin-top: 6px; font-size: 10px; }
  </style>
</head>
<body>
  <div class="center">
    <div class="store-name">${storeName}</div>
    ${storeAddr ? `<div class="sub">${storeAddr}</div>` : ''}
    ${storePhone ? `<div class="sub">Telp: ${storePhone}</div>` : ''}
  </div>
  <hr />
  ${bodyRows}
  <hr />
  <div class="center footer">${footer}</div>
</body>
</html>`;
}

function printViaBrowserIframe(data: ReceiptData, store?: Partial<StoreSettings>): void {
  if (typeof document === 'undefined') return;
  const html = buildPrintableReceiptHtml(data, store);
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const cleanup = () => {
    setTimeout(() => iframe.remove(), 500);
  };

  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch (err) {
      console.error('Browser print error:', err);
    } finally {
      cleanup();
    }
  };

  iframe.srcdoc = html;
}

/**
 * Triggers the native Tauri RJ-11 cash drawer pulse when running inside the desktop shell.
 *
 * @param overrideConfig - Optional unsaved printer configuration override for testing.
 * @returns `true` if the native drawer kick succeeded, otherwise `false`.
 * @example
 * await openCashDrawerIfSupported();
 */
export async function openCashDrawerIfSupported(
  overrideConfig?: NativePrinterOverride
): Promise<boolean> {
  if (!isTauriDesktop()) return false;
  try {
    const result = await openCashDrawerNative(overrideConfig);
    return result.ok;
  } catch (err) {
    console.warn('Native cash drawer kick failed:', err);
    return false;
  }
}

/**
 * Dispatches a receipt to the configured printer transport (`browser`, `bluetooth`, `cups`, or `native_desktop`).
 *
 * @param data - Typed receipt data (warung or agent).
 * @param store - Current StoreSettings or EffectivePrintSettings determining printer mode and branding.
 * @example
 * printReceipt(receiptData, effectivePrintSettings);
 */
export function printReceipt(data: ReceiptData, store?: Partial<EffectivePrintSettings>): void {
  const mode = store?.print_mode || DEFAULT_STORE_SETTINGS.print_mode;
  const paperWidth: ReceiptPaperWidth = store?.receipt_paper_width === 80 ? 80 : 58;
  const storeSettings = store as Partial<StoreSettings> | undefined;

  if (mode === 'native_desktop') {
    if (!isTauriDesktop()) {
      console.warn('Native desktop print selected outside Tauri, falling back to browser print.');
      printViaBrowserIframe(data, storeSettings);
      return;
    }
    const charWidth = paperWidth === 80 ? PAPER_WIDTH_80_COLS : PAPER_WIDTH_58_COLS;
    const payload = generateEscPosCommands(data, charWidth, storeSettings, { kickCashDrawer: true });
    void printRawEscPosNative(payload).catch(err => {
      console.warn('Native desktop print failed, falling back to browser print:', err);
      printViaBrowserIframe(data, storeSettings);
    });
    return;
  }

  if (mode === 'cups') {
    fetch('/api/print', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...data, paper_width: paperWidth }),
    })
      .then(res => {
        if (!res.ok) {
          console.error('printReceipt: Gagal mengirim perintah cetak ke server CUPS');
        }
      })
      .catch(err => {
        console.error('printReceipt error:', err);
      });
    return;
  }

  if (mode === 'bluetooth') {
    void printViaBluetooth(data, storeSettings).catch(err => {
      console.warn('Bluetooth print failed, falling back to browser print:', err);
      printViaBrowserIframe(data, storeSettings);
    });
    return;
  }

  printViaBrowserIframe(data, storeSettings);
}
