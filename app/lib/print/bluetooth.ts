/**
 * Web Bluetooth Thermal Printer (ESC/POS) Utility for Mobile & Tablet POS
 * Connects directly to Bluetooth 58mm/80mm Thermal Printers via Web Bluetooth API.
 */

import type { ReceiptData } from './receipt';
import type { StoreSettings } from '@/lib/store-settings-types';
import { generateEscPosCommands, type EscPosOptions } from './escpos';

export { generateEscPosCommands, type EscPosOptions };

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
