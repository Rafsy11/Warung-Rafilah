import React from 'react';

export type FahinexLogoVariant = 'horizontal' | 'vertical' | 'mark' | 'print-safe';
export type FahinexLogoTone = 'brand' | 'reversed' | 'monochrome' | 'auto';
export type FahinexLogoSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

export interface FahinexLogoProps {
  /** Lockup layout configuration per Fahinex Brand Guidelines v1.0 */
  variant?: FahinexLogoVariant;
  /**
   * Color mode:
   * - 'brand': Core Teal (#008080) mark + Slate Charcoal (#0F172A) wordmark
   * - 'reversed': Pure White (#FFFFFF) mark & wordmark (for #044A4D / dark surfaces)
   * - 'monochrome': Single-ink #0F172A mark & wordmark
   * - 'auto': Brand on light mode, Reversed white on dark mode
   */
  tone?: FahinexLogoTone;
  /** Semantic display scale obeying 1.65x symbol-to-cap-height & >=16px min mark */
  size?: FahinexLogoSize;
  /** Enforce official >=1.5U clear-space padding around the lockup */
  clearSpace?: boolean;
  className?: string;
}

const SIZE_MAP: Record<FahinexLogoSize, { markPx: number; fontPx: number; gapPx: number; padPx: number }> = {
  xs: { markPx: 20, fontPx: 15, gapPx: 6, padPx: 7 },
  sm: { markPx: 28, fontPx: 19, gapPx: 8, padPx: 9 },
  md: { markPx: 34, fontPx: 23, gapPx: 10, padPx: 11 },
  lg: { markPx: 44, fontPx: 30, gapPx: 12, padPx: 15 },
  xl: { markPx: 56, fontPx: 36, gapPx: 15, padPx: 18 },
};

// Exact master vector geometry extracted from Fahinex Brand Identity Guidelines v1.0 PDF (grid 100x100)
const PATHS_STANDARD = {
  pillar: 'M 9 56 A 20 20 0 0 1 29 36 L 43 36 L 43 96 L 9 96 Z',
  accel:  'M 43 4 L 91 4 L 91 16 A 20 20 0 0 1 71 36 L 43 36 Z',
  accent: 'M 51 45 L 73 45 L 73 49 A 19 19 0 0 1 54 68 L 51 68 Z',
} as const;

const PATHS_PRINT_SAFE = {
  pillar: 'M 9 57 A 20 20 0 0 1 29 37 L 42 37 L 42 96 L 9 96 Z',
  accel:  'M 44 4 L 91 4 L 91 15 A 20 20 0 0 1 71 35 L 44 35 Z',
  accent: 'M 51 45 L 73 45 L 73 49 A 19 19 0 0 1 54 68 L 51 68 Z',
} as const;

/**
 * Official Fahinex Brand Logo ("The Sculpted F").
 * Pure flat solid vector — never apply drop-shadow, glow, gradient, outline, or distortion.
 *
 * @param props - Lockup configuration, color tone, size, and optional clear-space wrapper.
 * @returns Accessible SVG logomark or horizontal/vertical lockup.
 * @example
 * <FahinexLogo variant="horizontal" tone="auto" size="md" />
 */
export default function FahinexLogo({
  variant = 'horizontal',
  tone = 'auto',
  size = 'md',
  clearSpace = false,
  className = '',
}: FahinexLogoProps) {
  const dims = SIZE_MAP[size];
  const paths = variant === 'print-safe' ? PATHS_PRINT_SAFE : PATHS_STANDARD;

  const markColorClass =
    tone === 'brand'
      ? 'text-[#008080]'
      : tone === 'reversed'
        ? 'text-white'
        : tone === 'monochrome'
          ? 'text-[#0F172A]'
          : 'text-[#008080] dark:text-white';

  const wordmarkColorClass =
    tone === 'brand'
      ? 'text-[#0F172A]'
      : tone === 'reversed'
        ? 'text-white'
        : tone === 'monochrome'
          ? 'text-[#0F172A]'
          : 'text-[#0F172A] dark:text-white';

  const markSvg = (
    <svg
      width={dims.markPx}
      height={dims.markPx}
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 block ${markColorClass}`}
      aria-hidden={variant === 'horizontal' || variant === 'vertical' ? true : undefined}
      role={variant === 'mark' || variant === 'print-safe' ? 'img' : undefined}
      aria-label={variant === 'mark' || variant === 'print-safe' ? 'Fahinex' : undefined}
    >
      <path d={paths.pillar} fill="currentColor" />
      <path d={paths.accel} fill="currentColor" />
      <path d={paths.accent} fill="currentColor" />
    </svg>
  );

  if (variant === 'mark' || variant === 'print-safe') {
    return (
      <span
        className={`inline-flex items-center justify-center shrink-0 select-none ${className}`}
        style={clearSpace ? { padding: `${dims.padPx}px` } : undefined}
      >
        {markSvg}
      </span>
    );
  }

  const isVertical = variant === 'vertical';

  return (
    <span
      className={`inline-flex ${isVertical ? 'flex-col' : 'flex-row'} items-center justify-center shrink-0 select-none ${className}`}
      style={{
        gap: `${dims.gapPx}px`,
        padding: clearSpace ? `${dims.padPx}px` : undefined,
      }}
    >
      {markSvg}
      <span
        className={`font-heading font-bold leading-none tracking-[-0.02em] ${wordmarkColorClass}`}
        style={{
          fontSize: `${dims.fontPx}px`,
          fontKerning: 'normal',
        }}
      >
        Fahinex
      </span>
    </span>
  );
}
