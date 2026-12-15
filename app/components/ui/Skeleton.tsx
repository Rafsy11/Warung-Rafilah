import React from 'react';

interface SkeletonBlockProps {
  className?: string;
}

/**
 * Accessible decorative loading placeholder following Fahinex Obsidian shimmer tokens.
 * Respects `prefers-reduced-motion: reduce` via `.fahinex-skeleton`.
 *
 * @param props.className Additional utility classes controlling dimensions and radius
 * @returns Decorative skeleton block element
 * @example <SkeletonBlock className="h-5 w-40 rounded-md" />
 */
export function SkeletonBlock({ className = '' }: SkeletonBlockProps) {
  return <div aria-hidden="true" className={`fahinex-skeleton rounded-lg ${className}`} />;
}

interface SkeletonCardGridProps {
  count?: number;
  columnsClassName?: string;
  label?: string;
}

/**
 * Multi-card KPI skeleton matching `StatCard` geometry to prevent CLS during data loads.
 *
 * @param props.count Number of skeleton stat cards (default 3)
 * @param props.columnsClassName Tailwind grid columns class
 * @param props.label Accessible status label for screen readers
 * @returns Grid of skeleton KPI cards
 * @example <SkeletonCardGrid count={3} label="Memuat ringkasan penjualan..." />
 */
export function SkeletonCardGrid({
  count = 3,
  columnsClassName = 'grid-cols-1 sm:grid-cols-3',
  label = 'Memuat data...',
}: SkeletonCardGridProps) {
  return (
    <div role="status" aria-live="polite" className={`grid gap-3 ${columnsClassName}`}>
      <span className="visually-hidden">{label}</span>
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          aria-hidden="true"
          className="rounded-xl border border-outline-variant bg-surface-container-lowest p-4 flex gap-3 items-start"
        >
          <SkeletonBlock className="w-9 h-9 rounded-lg shrink-0" />
          <div className="flex-1 flex flex-col gap-2 min-w-0">
            <SkeletonBlock className="h-3 w-24 rounded" />
            <SkeletonBlock className="h-6 w-36 rounded" />
            <SkeletonBlock className="h-2.5 w-20 rounded" />
          </div>
        </div>
      ))}
    </div>
  );
}

interface SkeletonTableRowsProps {
  rows?: number;
  label?: string;
}

/**
 * Table-row skeleton placeholder for catalog, reports, and audit tables.
 *
 * @param props.rows Number of placeholder rows (default 6)
 * @param props.label Accessible status text announced to screen readers
 * @returns Stack of shimmering table rows
 * @example <SkeletonTableRows rows={6} label="Memuat daftar produk..." />
 */
export function SkeletonTableRows({ rows = 6, label = 'Memuat data tabel...' }: SkeletonTableRowsProps) {
  return (
    <div role="status" aria-live="polite" className="p-3 sm:p-4 flex flex-col gap-2.5">
      <span className="visually-hidden">{label}</span>
      {Array.from({ length: rows }).map((_, idx) => (
        <div
          key={idx}
          aria-hidden="true"
          className="flex items-center justify-between gap-3 p-3 rounded-lg border border-outline-variant/40 bg-surface-container-low/50"
        >
          <div className="flex flex-col gap-1.5 flex-1 min-w-0">
            <SkeletonBlock className="h-3.5 w-2/5 max-w-52 rounded" />
            <SkeletonBlock className="h-2.5 w-1/4 max-w-32 rounded" />
          </div>
          <SkeletonBlock className="h-4 w-20 rounded shrink-0" />
          <SkeletonBlock className="h-6 w-16 rounded-full shrink-0" />
        </div>
      ))}
    </div>
  );
}

interface SkeletonWorkspaceTabProps {
  label?: string;
}

/**
 * Full-panel skeleton used while lazy-loaded Admin tabs hydrate.
 *
 * @param props.label Screen-reader status message
 * @returns Shimmering header + card + table placeholder layout
 * @example <SkeletonWorkspaceTab label="Memuat tab produk..." />
 */
export function SkeletonWorkspaceTab({ label = 'Memuat panel...' }: SkeletonWorkspaceTabProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex-1 flex flex-col gap-4 p-4 rounded-xl border border-outline-variant bg-surface-container-lowest h-full min-h-64 overflow-hidden"
    >
      <span className="visually-hidden">{label}</span>
      <div aria-hidden="true" className="flex items-center justify-between gap-3 pb-3 border-b border-outline-variant/40">
        <div className="flex flex-col gap-2">
          <SkeletonBlock className="h-5 w-48 rounded" />
          <SkeletonBlock className="h-3 w-72 max-w-full rounded" />
        </div>
        <div className="flex gap-2 shrink-0">
          <SkeletonBlock className="h-9 w-24 rounded-lg" />
          <SkeletonBlock className="h-9 w-28 rounded-lg" />
        </div>
      </div>
      <SkeletonTableRows rows={5} label={label} />
    </div>
  );
}
