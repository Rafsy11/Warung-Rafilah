/**
 * Web Bluetooth Thermal Printer (ESC/POS) Utility for Mobile & Tablet POS
 * Connects directly to Bluetooth 58mm/80mm Thermal Printers via Web Bluetooth API.
 */

import type { ReceiptData } from './receipt';
import { DEFAULT_STORE_SETTINGS, type StoreSettings } from '@/lib/store-settings-types';

const ESC = '\x1B';
const GS = '\x1D';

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

function padLine(left: string, right: string, width = 32): string {
  const spaceCount = Math.max(1, width - left.length - right.length);
  return left + ' '.repeat(spaceCount) + right;
}

/**
 * Generates ESC/POS thermal receipt bytes using dynamic store branding metadata.
 *
 * @param data - Typed retail receipt data.
 * @param charWidth - Optional printer character width (defaults to 48 for 80mm, 32 for 58mm).
 * @param store - Optional store settings overriding default store header/footer/paper width.
 * @returns Encoded UTF-8 ESC/POS command buffer.
 * @example
 * generateEscPosCommands(receipt, undefined, { store_name: 'Toko Makmur', receipt_paper_width: 80 });
 */
export function generateEscPosCommands(
  data: ReceiptData,
  charWidth?: number,
  store?: Partial<StoreSettings>
): Uint8Array {
  const width = charWidth ?? (store?.receipt_paper_width === 80 ? 48 : 32);
  const storeName = stripControlBytes(store?.store_name?.trim() || DEFAULT_STORE_SETTINGS.store_name).toUpperCase();
  const storeAddr = stripControlBytes(store?.store_address?.trim() || '');
  const storePhone = stripControlBytes(store?.store_phone?.trim() || '');
  const receiptFooter = stripControlBytes(store?.receipt_footer?.trim() || DEFAULT_STORE_SETTINGS.receipt_footer, 200);

  let text = '';

  // Initialize printer
  text += `${ESC}@`;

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

  const method = data.payment_method.toUpperCase();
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

interface PrintCharacteristic { properties: { write: boolean; writeWithoutResponse: boolean }; writeValue(value: Uint8Array): Promise<void>; }
interface PrintDevice { gatt: { connected: boolean; connect(): Promise<{ getPrimaryServices(): Promise<Array<{ getCharacteristics(): Promise<PrintCharacteristic[]> }>> }> }; }
type BluetoothNavigator = Navigator & { bluetooth?: { requestDevice(options: { filters: { services: string[] }[]; optionalServices: string[] }): Promise<PrintDevice> } };
let cachedBluetoothDevice: PrintDevice | null = null;
let cachedCharacteristic: PrintCharacteristic | null = null;

export async function printViaBluetooth(
  data: ReceiptData,
  store?: Partial<StoreSettings>
): Promise<boolean> {
  const bluetooth = typeof navigator !== 'undefined' ? (navigator as BluetoothNavigator).bluetooth : undefined;
  if (typeof window === 'undefined' || !bluetooth) {
    throw new Error('Web Bluetooth hanya didukung di Chrome/Edge (Android/Desktop). Pada iOS/Safari, gunakan mode Printer Browser / PDF.');
  }

  try {
    let characteristic = cachedCharacteristic;

    if (!characteristic || !cachedBluetoothDevice?.gatt?.connected) {
      const device = await bluetooth.requestDevice({
        filters: [{ services: ['000018f0-0000-1000-8000-00805f9b34fb'] }],
        optionalServices: ['000018f0-0000-1000-8000-00805f9b34fb', '49535343-fe7d-4ae5-8fa9-9fafd205e455', 'e7810a71-73ae-499d-8c15-faa9aef0c3f2']
      });

      const server = await device.gatt.connect();
      cachedBluetoothDevice = device;

      const services = await server.getPrimaryServices();
      for (const service of services) {
        const characteristics = await service.getCharacteristics();
        for (const char of characteristics) {
          if (char.properties.write || char.properties.writeWithoutResponse) {
            characteristic = char;
            cachedCharacteristic = char;
            break;
          }
        }
        if (characteristic) break;
      }
    }

    if (!characteristic) {
      throw new Error('Tidak dapat menemukan characteristic printer untuk menulis data.');
    }

    const charWidth = store?.receipt_paper_width === 80 ? 48 : 32;
    const payload = generateEscPosCommands(data, charWidth, store);
    const chunkSize = 512;
    for (let i = 0; i < payload.length; i += chunkSize) {
      const chunk = payload.slice(i, i + chunkSize);
      await characteristic.writeValue(chunk);
    }

    return true;
  } catch (err) {
    console.error('Bluetooth Print Error:', err);
    throw err;
  }
}
