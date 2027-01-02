"use client";

import React, { useState } from 'react';
import { Minus } from 'lucide-react';
import type { CachedProduct } from '@/lib/cache/product-cache';
import { resolveProductStock } from '@/lib/pos/cart-stock';
import { classifyStockLevel } from '@/lib/pos/stock-alerts';
import {
  getProductMonogram,
  getProductMonogramTone,
} from '@/lib/pos/catalog-monogram';
import { formatDiscountBadgeText } from '@/lib/pos/discounts';
import type { Discount } from '@/types/api';

const EAGER_IMAGE_COUNT = 8;
const DEFERRED_CARD_INDEX = 12;

export interface CatalogProductCardProps {
  product: CachedProduct;
  index: number;
  inCartQty: number;
  activeGlobalDiscount?: Discount | null;
  onAdd: (barcode: string) => void;
  onDecrement?: (productId: string) => void;
}

function resolveDiscountedPrice(
  product: CachedProduct,
  activeGlobalDiscount?: Discount | null
): {
  basePrice: number;
  effectivePrice: number;
  promoLabel: string | null;
  promoType: 'product' | 'category' | 'global' | null;
} {
  const basePrice = Math.max(0, Number(product.sell_price) || 0);
  const disc = product.active_discount;
  if (disc && basePrice > 0) {
    const value = Math.max(0, Number(disc.discount_value) || 0);
    if (value > 0) {
      const discountAmount =
        disc.value_type === 'percentage'
          ? Math.round((basePrice * Math.min(100, value)) / 100)
          : value;
      const effectivePrice =
        disc.discount_type === 'global'
          ? basePrice
          : Math.max(0, basePrice - discountAmount);
      const promoLabel = formatDiscountBadgeText({
        name: disc.name,
        discount_type: disc.discount_type,
        value_type: disc.value_type,
        discount_value: value,
      });
      return { basePrice, effectivePrice, promoLabel, promoType: disc.discount_type };
    }
  }
  if (activeGlobalDiscount && basePrice > 0) {
    const value = Math.max(0, Number(activeGlobalDiscount.discount_value) || 0);
    if (value > 0) {
      return {
        basePrice,
        effectivePrice: basePrice,
        promoLabel: formatDiscountBadgeText(activeGlobalDiscount),
        promoType: 'global',
      };
    }
  }
  return { basePrice, effectivePrice: basePrice, promoLabel: null, promoType: null };
}

/**
 * Touch-friendly 4:3 visual catalog card for F&B/cafe/boutique cashier workflows.
 * Uses a single whole-card button for `+1` plus a sibling corner `−` button (no nested buttons)
 * and renders a deterministic pastel 2-letter monogram when no image is set or loading fails.
 */
export default function CatalogProductCard({
  product,
  index,
  inCartQty,
  activeGlobalDiscount = null,
  onAdd,
  onDecrement,
}: CatalogProductCardProps) {
  const [failedVersion, setFailedVersion] = useState<string | null>(null);

  const stockInfo = resolveProductStock(product);
  const remaining = Math.max(0, stockInfo.maxStock - inCartQty);
  const outOfStock = stockInfo.maxStock <= 0;
  const atMax = !outOfStock && remaining <= 0;
  const priceUnset = (Number(product.sell_price) || 0) <= 0;
  const unavailable = outOfStock || atMax || priceUnset;
  const stockAlert = classifyStockLevel(remaining, product.reorder_threshold);

  const { basePrice, effectivePrice, promoLabel, promoType } = resolveDiscountedPrice(
    product,
    activeGlobalDiscount
  );
  const hasPromo = promoLabel !== null;
  const hasUnitPriceReduction = hasPromo && promoType !== 'global' && effectivePrice < basePrice;

  const imageVersion = product.image_version ?? null;
  const canShowImage = Boolean(
    product.has_image && imageVersion && failedVersion !== imageVersion
  );
  const imageSrc = canShowImage
    ? `/api/products/${product.id}/image?v=${encodeURIComponent(imageVersion!)}`
    : null;

  const monogram = getProductMonogram(product.name);
  const monogramTone = getProductMonogramTone(product.category || product.name);
  const isDeferred = index >= DEFERRED_CARD_INDEX;
  const isLazy = index >= EAGER_IMAGE_COUNT;

  const cardLabel = priceUnset
    ? `${product.name}, belum ada harga`
    : outOfStock
      ? `${product.name}, stok habis`
      : atMax
        ? `${product.name}, stok maksimal ${stockInfo.maxStock} sudah di keranjang`
        : `Tambah ${product.name}, Rp ${effectivePrice.toLocaleString('id-ID')}`;

  return (
    <article
      data-in-cart={inCartQty > 0 ? 'true' : 'false'}
      data-unavailable={unavailable ? 'true' : 'false'}
      className={`catalog-product-card${isDeferred ? ' catalog-card-deferred' : ''}`}
    >
      <button
        type="button"
        aria-disabled={unavailable}
        aria-label={cardLabel}
        title={
          priceUnset
            ? `Harga jual ${product.name} belum diatur oleh Pemilik`
            : outOfStock
              ? `Stok ${product.name} habis`
              : `${product.name}${inCartQty > 0 && onDecrement ? ' · Klik kanan untuk kurangi 1' : ''}`
        }
        onClick={() => onAdd(product.barcode)}
        onContextMenu={e => {
          if (!onDecrement || inCartQty <= 0) return;
          e.preventDefault();
          onDecrement(product.id);
        }}
        className={`w-full h-full flex flex-col items-stretch text-left bg-transparent border-0 p-0 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary ${
          unavailable ? 'cursor-not-allowed' : 'cursor-pointer'
        }`}
      >
        <div className="catalog-card-media shrink-0">
          {imageSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={imageSrc}
              alt={product.name}
              loading={isLazy ? 'lazy' : undefined}
              decoding={isLazy ? 'async' : undefined}
              width={360}
              height={270}
              onError={() => setFailedVersion(imageVersion)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div
              aria-hidden="true"
              className={`w-full h-full flex items-center justify-center font-heading text-2xl font-bold tracking-tight select-none ${monogramTone}`}
            >
              {monogram}
            </div>
          )}

          {hasPromo && !outOfStock && (
            <span
              title={promoLabel}
              className={`pointer-events-none absolute bottom-1.5 left-1.5 right-1.5 truncate px-1.5 py-0.5 rounded-md text-[0.625rem] font-bold leading-tight shadow-sm ${
                promoType === 'global'
                  ? 'bg-primary text-on-primary'
                  : promoType === 'category'
                    ? 'bg-warning-container text-on-warning-container border border-warning/40'
                    : 'bg-error text-on-error'
              }`}
            >
              {promoLabel}
            </span>
          )}

          {outOfStock && (
            <div className="pointer-events-none absolute inset-0 bg-background/65 flex items-center justify-center">
              <span className="px-2 py-0.5 rounded-md bg-error-container text-on-error-container border border-error/35 text-[0.6875rem] font-bold">
                Habis
              </span>
            </div>
          )}
        </div>

        <div className="flex-1 flex flex-col justify-between gap-1.5 p-2.5 min-w-0">
          <p className="text-xs font-semibold text-on-surface leading-snug line-clamp-2 break-words">
            {product.name}
          </p>

          <div className="flex flex-col gap-0.5 min-w-0">
            <div className="flex items-baseline justify-between gap-1.5 flex-wrap">
              <span
                className={`font-mono text-xs sm:text-[0.8125rem] font-bold tabular-nums leading-tight ${
                  priceUnset
                    ? 'text-warning'
                    : unavailable
                      ? 'text-on-surface-variant'
                      : 'text-on-surface'
                }`}
              >
                {priceUnset
                  ? 'Belum ada harga'
                  : `Rp ${effectivePrice.toLocaleString('id-ID')}`}
              </span>
              {hasUnitPriceReduction && (
                <span className="font-mono text-[0.625rem] text-on-surface-variant line-through tabular-nums">
                  Rp {basePrice.toLocaleString('id-ID')}
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-1 min-w-0">
              <span
                className={`font-mono text-[0.625rem] tabular-nums truncate ${
                  outOfStock
                    ? 'text-error font-semibold'
                    : atMax || stockAlert === 'critical' || stockAlert === 'approaching'
                      ? 'text-warning font-semibold'
                      : 'text-on-surface-variant'
                }`}
              >
                {outOfStock
                  ? 'Stok habis'
                  : atMax
                    ? `Maks (${stockInfo.maxStock})`
                    : stockAlert === 'critical'
                      ? `Kritis (${remaining})`
                      : stockAlert === 'approaching'
                        ? `Sisa ${remaining}`
                        : `Stok ${remaining}`}
              </span>
              {product.category && (
                <span className="text-[0.625rem] text-on-surface-variant truncate max-w-[55%]">
                  {product.category}
                </span>
              )}
            </div>
          </div>
        </div>
      </button>

      {inCartQty > 0 && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1.5 right-1.5 z-10 min-w-[1.5rem] px-1.5 py-0.5 rounded-full bg-primary text-on-primary font-mono text-[0.6875rem] font-bold text-center tabular-nums shadow-sm"
        >
          {inCartQty}x
        </span>
      )}

      {inCartQty > 0 && onDecrement && (
        <button
          type="button"
          onClick={e => {
            e.stopPropagation();
            onDecrement(product.id);
          }}
          aria-label={`Kurangi 1 ${product.name}`}
          title={`Kurangi 1 ${product.name}`}
          className="absolute top-1.5 left-1.5 z-10 w-7 h-7 min-w-[28px] min-h-[28px] rounded-full bg-surface-container-lowest/95 hover:bg-error hover:text-on-error border border-outline-variant text-on-surface flex items-center justify-center shadow-sm cursor-pointer transition-colors"
        >
          <Minus size={14} aria-hidden="true" />
        </button>
      )}
    </article>
  );
}
