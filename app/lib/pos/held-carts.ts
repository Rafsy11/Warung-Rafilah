import type { CartItem } from '@/types/pos';

export const MAX_HELD_CARTS = 5;

export interface HeldCart {
  id: string;
  label: string;
  items: CartItem[];
  discount: number;
  total: number;
  savedAt: string;
}

/**
 * Parks the current cart into the held-carts queue (capped at MAX_HELD_CARTS).
 *
 * @param list - Existing held carts list.
 * @param items - Active cart items to park.
 * @param discount - Active cart discount amount.
 * @param label - Optional short label (defaults to timestamp-based label).
 * @returns Updated list and created entry, or an error if empty/full.
 * @example
 * holdCart([], cartItems, 0, 'Pembeli #1');
 */
export function holdCart(
  list: HeldCart[],
  items: CartItem[],
  discount: number,
  label?: string
): { ok: boolean; list: HeldCart[]; held?: HeldCart; error?: string } {
  if (!items.length) {
    return { ok: false, list, error: 'Keranjang kosong tidak bisa ditahan.' };
  }
  if (list.length >= MAX_HELD_CARTS) {
    return { ok: false, list, error: `Maksimal ${MAX_HELD_CARTS} transaksi parkir. Pulihkan atau hapus salah satu dulu.` };
  }

  const subtotal = items.reduce((sum, item) => sum + item.subtotal, 0);
  const safeDiscount = Math.max(0, Math.min(subtotal, discount));
  const now = new Date();
  const id = `hold-${now.getTime()}-${Math.floor(Math.random() * 1000)}`;
  const defaultLabel = `Antrean ${now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`;
  const held: HeldCart = {
    id,
    label: (label || '').trim().slice(0, 40) || defaultLabel,
    items: items.map(item => ({ ...item })),
    discount: safeDiscount,
    total: Math.max(0, subtotal - safeDiscount),
    savedAt: now.toISOString(),
  };

  return { ok: true, list: [held, ...list], held };
}

/**
 * Removes and returns a specific held cart by ID so it can be restored into the active counter.
 *
 * @param list - Existing held carts list.
 * @param id - Held cart identifier to pop.
 * @returns Popped cart (if found) and remaining held carts.
 * @example
 * const { popped, remaining } = popHeldCart(list, heldId);
 */
export function popHeldCart(
  list: HeldCart[],
  id: string
): { popped: HeldCart | null; remaining: HeldCart[] } {
  const target = list.find(entry => entry.id === id) ?? null;
  if (!target) return { popped: null, remaining: list };
  return {
    popped: target,
    remaining: list.filter(entry => entry.id !== id),
  };
}

/**
 * Deletes a held cart entry without restoring it.
 *
 * @param list - Existing held carts list.
 * @param id - Held cart identifier to discard.
 * @returns Updated list without the removed entry.
 */
export function removeHeldCart(list: HeldCart[], id: string): HeldCart[] {
  return list.filter(entry => entry.id !== id);
}

/**
 * Safely parses held carts from browser localStorage.
 */
export function loadHeldCarts(storageKey: string): HeldCart[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is HeldCart =>
        Boolean(entry && typeof entry.id === 'string' && Array.isArray(entry.items) && entry.items.length > 0)
      )
      .slice(0, MAX_HELD_CARTS);
  } catch {
    return [];
  }
}

/**
 * Safely persists held carts into browser localStorage.
 */
export function saveHeldCarts(storageKey: string, list: HeldCart[]): void {
  if (typeof window === 'undefined') return;
  try {
    if (list.length === 0) {
      localStorage.removeItem(storageKey);
    } else {
      localStorage.setItem(storageKey, JSON.stringify(list.slice(0, MAX_HELD_CARTS)));
    }
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}
