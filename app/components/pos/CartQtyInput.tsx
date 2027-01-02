'use client';

import React, { useState } from 'react';
import { sanitizeNumericFieldInput } from '@/lib/pos/product-input-validation';

export interface CartQtyInputProps {
  id?: string;
  itemId: string;
  itemName: string;
  qty: number;
  maxStock?: number;
  describedById?: string;
  size?: 'sm' | 'md' | 'touch';
  onChangeQty: (id: string, newQty: number) => void;
  onWarning?: (msg: string) => void;
}

const SIZE_CLASSES: Record<NonNullable<CartQtyInputProps['size']>, string> = {
  sm: 'w-10 text-center font-mono font-bold text-xs bg-transparent text-on-surface focus:outline-none tabular-nums',
  md: 'w-12 min-h-[28px] text-center font-mono font-bold text-xs bg-surface-dim border border-outline-variant rounded-md px-1 text-on-surface focus:border-primary focus:outline-none tabular-nums',
  touch: 'w-12 min-h-[36px] text-center font-mono font-semibold text-sm bg-transparent text-on-surface focus:outline-none tabular-nums',
};

/**
 * Shared direct-keyboard numeric quantity input for POS carts (`QA2-07`).
 * Marks `data-local-escape="true"` so pressing Escape reverts drafts locally
 * instead of triggering global cart-clear confirmation.
 */
export default function CartQtyInput({
  id,
  itemId,
  itemName,
  qty,
  maxStock,
  describedById,
  size = 'sm',
  onChangeQty,
  onWarning,
}: CartQtyInputProps) {
  const [draft, setDraft] = useState<{ baseQty: number; text: string } | null>(null);
  const displayValue = draft && draft.baseQty === qty ? draft.text : String(qty);
  const isInvalid = typeof maxStock === 'number' && (maxStock <= 0 || qty > maxStock);

  return (
    <input
      id={id ?? `input-qty-${itemId}`}
      type="text"
      inputMode="numeric"
      data-local-escape="true"
      value={displayValue}
      aria-label={`Kuantitas ${itemName}`}
      aria-describedby={describedById}
      aria-invalid={isInvalid ? 'true' : 'false'}
      onFocus={e => e.currentTarget.select()}
      onChange={e => {
        const res = sanitizeNumericFieldInput(e.target.value, {
          kind: 'quantity',
          previousValue: displayValue,
        });
        if (res.warning) {
          onWarning?.(res.warning);
          return;
        }
        const raw = res.digits;
        if (raw === '') {
          setDraft({ baseQty: qty, text: '' });
          return;
        }
        const parsed = parseInt(raw, 10);
        if (!Number.isFinite(parsed) || parsed < 1) {
          setDraft({ baseQty: qty, text: raw });
          return;
        }
        if (typeof maxStock === 'number' && parsed > maxStock) {
          onChangeQty(itemId, parsed);
          setDraft(null);
          return;
        }
        setDraft({ baseQty: parsed, text: raw });
        onChangeQty(itemId, parsed);
      }}
      onBlur={() => {
        if (!draft) return;
        const parsed = parseInt(draft.text, 10);
        setDraft(null);
        if (Number.isFinite(parsed) && parsed >= 1 && parsed !== qty) {
          onChangeQty(itemId, parsed);
        }
      }}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setDraft(null);
          e.currentTarget.blur();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          onChangeQty(itemId, qty + 1);
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (qty > 1) onChangeQty(itemId, qty - 1);
        }
      }}
      className={SIZE_CLASSES[size]}
    />
  );
}
