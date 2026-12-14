/**
 * Universal receipt printing router supporting Browser Print/PDF (58mm thermal),
 * Web Bluetooth ESC/POS, and Server CUPS thermal printers.
 */

import { DEFAULT_STORE_SETTINGS, type StoreSettings } from '@/lib/store-settings-types';
import { printViaBluetooth } from '@/lib/print/bluetooth';

export interface WarungReceiptData {
  type: 'warung';
  transaction_code: string;
  cashier: string;
  items: { name: string; qty: number; unit_price: number; subtotal: number }[];
  total: number;
  discount?: number;
  payment_method: 'CASH' | 'QRIS' | 'SPLIT' | 'DEBT';
  payment_received: number;
  split_cash_amount?: number;
  split_qris_amount?: number;
  change: number;
  timestamp: Date | string;
}

export interface AgentReceiptData {
  type: 'agent';
  transaction_code: string;
  operator: string;
  service_label: string;
  customer_phone?: string;
  amount: number;
  admin_fee: number;
  total_charge: number;
  commission: number;
  timestamp: Date | string;
}

export type ReceiptData = WarungReceiptData | AgentReceiptData;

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
 * Generates sanitized, print-ready 58mm thermal / PDF HTML for browser printing.
 *
 * @param data - Retail or agent receipt payload.
 * @param store - Optional store settings for dynamic header/footer.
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

    const discountHtml =
      data.discount && data.discount > 0
        ? `<div class="row"><span>Subtotal</span><span>${fmtRp(data.total + data.discount)}</span></div>
           <div class="row"><span>Diskon</span><span>-${fmtRp(data.discount)}</span></div>`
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
    } else if (method === 'DEBT') {
      const sisa = Math.max(0, data.total - data.payment_received);
      paymentHtml = `
        <div class="row"><span>Bayar (Bon)</span><span></span></div>
        ${data.payment_received > 0 ? `<div class="row"><span>- DP Tunai</span><span>${fmtRp(data.payment_received)}</span></div>` : ''}
        <div class="row"><span>- Sisa Bon</span><span>${fmtRp(sisa)}</span></div>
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

    bodyRows = `
      <div class="meta">
        <div class="row"><span>Tgl</span><span>${escapeHtml(dateStr)} ${escapeHtml(timeStr)}</span></div>
        <div class="row"><span>Kasir</span><span>${escapeHtml(data.cashier)}</span></div>
        <div class="row"><span>Struk</span><span>${escapeHtml(data.transaction_code)}</span></div>
      </div>
      <hr />
      <div class="items">${itemsHtml}</div>
      <hr />
      ${discountHtml}
      <div class="row total"><span>TOTAL</span><span>${fmtRp(data.total)}</span></div>
      <hr />
      ${paymentHtml}
    `;
  } else {
    bodyRows = `
      <div class="center bold">${escapeHtml(data.service_label.toUpperCase())}</div>
      <hr />
      <div class="meta">
        <div class="row"><span>Tgl</span><span>${escapeHtml(dateStr)} ${escapeHtml(timeStr)}</span></div>
        <div class="row"><span>Opr</span><span>${escapeHtml(data.operator)}</span></div>
        <div class="row"><span>Struk</span><span>${escapeHtml(data.transaction_code)}</span></div>
        ${data.customer_phone ? `<div class="row"><span>No. HP</span><span>${escapeHtml(data.customer_phone)}</span></div>` : ''}
      </div>
      <hr />
      <div class="row"><span>Nominal</span><span>${fmtRp(data.amount)}</span></div>
      <div class="row"><span>Biaya Admin</span><span>${fmtRp(data.admin_fee)}</span></div>
      <div class="row total"><span>TOTAL</span><span>${fmtRp(data.total_charge)}</span></div>
    `;
  }

  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>Struk ${escapeHtml(data.transaction_code)}</title>
  <style>
    @page { size: 58mm auto; margin: 2mm; }
    * { box-sizing: border-box; }
    body {
      width: 54mm;
      margin: 0 auto;
      padding: 4px 2px;
      font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      line-height: 1.35;
      color: #000;
      background: #fff;
    }
    .center { text-align: center; }
    .bold { font-weight: 700; }
    .store-name { font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.02em; }
    .sub { font-size: 10px; }
    hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
    .row { display: flex; justify-content: space-between; gap: 6px; }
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
 * Dispatches a receipt to the configured printer transport (`browser`, `bluetooth`, or `cups`).
 *
 * @param data - Typed receipt data (warung or agent).
 * @param store - Current StoreSettings determining printer mode and branding.
 * @example
 * printReceipt(receiptData, storeSettings);
 */
export function printReceipt(data: ReceiptData, store?: Partial<StoreSettings>): void {
  const mode = store?.print_mode || DEFAULT_STORE_SETTINGS.print_mode;

  if (mode === 'cups') {
    fetch('/api/print', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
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
    void printViaBluetooth(data, store).catch(err => {
      console.warn('Bluetooth print failed, falling back to browser print:', err);
      printViaBrowserIframe(data, store);
    });
    return;
  }

  printViaBrowserIframe(data, store);
}
