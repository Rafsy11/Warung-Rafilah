/** Device-local, read-only data. Never store sessions, cost prices, or customer details here. */
export const MOBILE_SNAPSHOT_KEY = 'warung-mobile-snapshot-v1';
export const MOBILE_SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000;
export const MOBILE_SNAPSHOT_PRODUCT_LIMIT = 1000;

export interface MobileSnapshotProduct {
  id: string;
  name: string;
  barcode: string | null;
  unit: string;
  sell_price: number;
  stock_qty: number;
}

export interface MobileSnapshotSummary {
  date: string;
  transaction_count: number;
  gross_revenue: number;
}

export interface MobileSnapshotData {
  products: MobileSnapshotProduct[];
  summary: MobileSnapshotSummary | null;
}

export interface MobileSnapshot extends MobileSnapshotData {
  version: 1;
  userId: string;
  savedAt: number;
  expiresAt: number;
}

function cleanData(data: MobileSnapshotData): MobileSnapshotData {
  const products = data.products.slice(0, MOBILE_SNAPSHOT_PRODUCT_LIMIT).filter(product =>
    typeof product.id === 'string' && typeof product.name === 'string' &&
    typeof product.unit === 'string' && (typeof product.barcode === 'string' || product.barcode === null) &&
    Number.isFinite(product.sell_price) && product.sell_price >= 0 && Number.isFinite(product.stock_qty)
  ).map(product => ({
    id: product.id.slice(0, 100),
    name: product.name.slice(0, 300),
    barcode: product.barcode?.slice(0, 100) ?? null,
    unit: product.unit.slice(0, 50),
    sell_price: product.sell_price,
    stock_qty: product.stock_qty,
  }));
  const summary = data.summary;
  return {
    products,
    summary: summary && /^\d{4}-\d{2}-\d{2}$/.test(summary.date) &&
      Number.isInteger(summary.transaction_count) && summary.transaction_count >= 0 &&
      Number.isFinite(summary.gross_revenue) && summary.gross_revenue >= 0 ? {
        date: summary.date,
        transaction_count: summary.transaction_count,
        gross_revenue: summary.gross_revenue,
      } : null,
  };
}

export function clearMobileSnapshot(): void {
  try { window.localStorage.removeItem(MOBILE_SNAPSHOT_KEY); } catch { /* Storage may be disabled. */ }
}

export function saveMobileSnapshot(userId: string, data: MobileSnapshotData, sessionExpiresAt?: number): boolean {
  if (!userId) { clearMobileSnapshot(); return false; }
  const savedAt = Date.now();
  const expiresAt = Math.min(savedAt + MOBILE_SNAPSHOT_TTL_MS, sessionExpiresAt ?? Infinity);
  if (!Number.isFinite(expiresAt) || expiresAt <= savedAt) { clearMobileSnapshot(); return false; }
  try {
    const snapshot: MobileSnapshot = { version: 1, userId, savedAt, expiresAt, ...cleanData(data) };
    window.localStorage.setItem(MOBILE_SNAPSHOT_KEY, JSON.stringify(snapshot));
    return true;
  } catch {
    clearMobileSnapshot();
    return false;
  }
}

export function getMobileSnapshot(userId?: string): MobileSnapshot | null {
  try {
    const raw = window.localStorage.getItem(MOBILE_SNAPSHOT_KEY);
    if (!raw) return null;
    const snapshot = JSON.parse(raw) as MobileSnapshot;
    const now = Date.now();
    if (snapshot.version !== 1 || typeof snapshot.userId !== 'string' || !snapshot.userId ||
        (userId !== undefined && snapshot.userId !== userId) || !Array.isArray(snapshot.products) ||
        !Number.isFinite(snapshot.savedAt) || !Number.isFinite(snapshot.expiresAt) ||
        snapshot.savedAt > now || snapshot.expiresAt <= now || snapshot.expiresAt <= snapshot.savedAt ||
        snapshot.expiresAt - snapshot.savedAt > MOBILE_SNAPSHOT_TTL_MS) {
      clearMobileSnapshot();
      return null;
    }
    return { version: 1, userId: snapshot.userId, savedAt: snapshot.savedAt, expiresAt: snapshot.expiresAt, ...cleanData(snapshot) };
  } catch {
    clearMobileSnapshot();
    return null;
  }
}
