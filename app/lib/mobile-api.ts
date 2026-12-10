export type MobileProduct = { id: string; name: string; barcode: string; unit: string; sell_price: string | number; stock_qty: string | number; reorder_threshold?: string | number };
export type MobileSummary = { sale_date: string; transaction_count: number; gross_revenue: string | number; cash_revenue: string | number; qris_revenue: string | number };

export function jakartaDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  return ['year', 'month', 'day'].map(type => parts.find(p => p.type === type)!.value).join('-');
}

export class MobileApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function mobileGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { cache: 'no-store', signal });
  if (!response.ok) {
    throw new MobileApiError(response.status === 401 ? 'Sesi berakhir. Silakan masuk kembali.' : 'POS belum bisa dihubungi. Periksa koneksi HP dan pastikan PC kasir menyala.', response.status);
  }
  return response.json() as Promise<T>;
}

export const rupiah = (value: string | number) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Number(value));
