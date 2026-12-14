/**
 * Web Bluetooth Thermal Printer (ESC/POS) Utility for Mobile & Tablet POS
 * Connects directly to Bluetooth 58mm/80mm Thermal Printers via Web Bluetooth API.
 */

import type { ReceiptData, WarungReceiptData, AgentReceiptData } from './receipt';
import { DEFAULT_STORE_SETTINGS, type StoreSettings } from '@/lib/store-settings-types';

const ESC = '\x1B';
const GS = '\x1D';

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
 * @param data - Typed retail or agent receipt data.
 * @param charWidth - Printer character width (default 32 for 58mm thermal rolls).
 * @param store - Optional store settings overriding default store header/footer.
 * @returns Encoded UTF-8 ESC/POS command buffer.
 * @example
 * generateEscPosCommands(receipt, 32, { store_name: 'Toko Makmur' });
 */
export function generateEscPosCommands(
  data: ReceiptData,
  charWidth = 32,
  store?: Partial<StoreSettings>
): Uint8Array {
  const storeName = (store?.store_name?.trim() || DEFAULT_STORE_SETTINGS.store_name).toUpperCase();
  const storeAddr = store?.store_address?.trim() || '';
  const storePhone = store?.store_phone?.trim() || '';
  const receiptFooter = store?.receipt_footer?.trim() || DEFAULT_STORE_SETTINGS.receipt_footer;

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
  text += '-'.repeat(charWidth) + '\n';

  if (data.type === 'warung') {
    const d = data as WarungReceiptData;
    const ts = new Date(d.timestamp);
    const dateStr = `${ts.toLocaleDateString('id-ID')} ${ts.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`;

    text += `${ESC}a\x00`;
    text += `No   : ${d.transaction_code}\n`;
    text += `Waktu: ${dateStr}\n`;
    text += `Kasir: ${d.cashier}\n`;
    text += '-'.repeat(charWidth) + '\n';

    d.items.forEach(item => {
      text += `${item.name}\n`;
      const qtyPrice = `${item.qty} x ${formatRp(item.unit_price)}`;
      const subtotal = formatRp(item.subtotal);
      text += padLine(qtyPrice, subtotal, charWidth) + '\n';
    });

    text += '-'.repeat(charWidth) + '\n';
    text += `${ESC}E\x01`;
    text += padLine('TOTAL', formatRp(d.total), charWidth) + '\n';
    text += `${ESC}E\x00`;

    if (d.discount && d.discount > 0) {
      text += padLine('Hemat', formatRp(d.discount), charWidth) + '\n';
    }

    text += padLine(`Bayar (${d.payment_method})`, formatRp(d.payment_received), charWidth) + '\n';
    text += padLine('Kembali', formatRp(d.change), charWidth) + '\n';
  } else {
    const d = data as AgentReceiptData;
    const ts = new Date(d.timestamp);
    const dateStr = `${ts.toLocaleDateString('id-ID')} ${ts.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`;

    text += `${ESC}a\x00`;
    text += `No   : ${d.transaction_code}\n`;
    text += `Waktu: ${dateStr}\n`;
    text += `Layanan: ${d.service_label}\n`;
    if (d.customer_phone) text += `No.HP  : ${d.customer_phone}\n`;
    text += '-'.repeat(charWidth) + '\n';
    text += padLine('Nominal', formatRp(d.amount), charWidth) + '\n';
    text += padLine('Biaya Admin', formatRp(d.admin_fee), charWidth) + '\n';
    text += '-'.repeat(charWidth) + '\n';
    text += `${ESC}E\x01`;
    text += padLine('TOTAL BAYAR', formatRp(d.total_charge), charWidth) + '\n';
    text += `${ESC}E\x00`;
  }

  // Footer
  text += '-'.repeat(charWidth) + '\n';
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
    throw new Error('Web Bluetooth tidak didukung pada browser ini. Gunakan Chrome di Android.');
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

    const payload = generateEscPosCommands(data, 32, store);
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
