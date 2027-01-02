'use client';

import React, { useMemo, useState } from 'react';
import { BarChart3, Layers, PieChart } from 'lucide-react';

export interface FinancialSeriesPoint {
  label: string;
  bucket_start: string;
  bucket_end: string;
  revenue: number;
  cogs: number;
  gross_profit: number;
  shrinkage: number;
  opex: number;
  net_profit: number;
  transactions: number;
}

export interface ExpenseCategoryPoint {
  category: string;
  amount: number;
}

export interface InventoryCategoryPoint {
  category: string;
  valuation: number;
  item_count: number;
  low_stock_count: number;
}

interface FinancialChartsProps {
  timeSeries: FinancialSeriesPoint[];
  grossRevenue: number;
  totalCogs: number;
  shrinkageLoss: number;
  operatingExpenses: number;
  netProfit: number;
  expenseByCategory: ExpenseCategoryPoint[];
  inventoryByCategory: InventoryCategoryPoint[];
  totalActiveItems: number;
  lowStockCount: number;
}

function formatShortRp(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(1)}M`;
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(1)}jt`;
  if (abs >= 1_000) return `${sign}${Math.round(abs / 1_000)}rb`;
  return `${sign}${Math.round(abs)}`;
}

function formatFullRp(val: number): string {
  const rounded = Math.round(val || 0);
  return rounded < 0
    ? `-Rp ${Math.abs(rounded).toLocaleString('id-ID')}`
    : `Rp ${rounded.toLocaleString('id-ID')}`;
}

/**
 * Zero-dependency responsive SVG & CSS charts for Laba Rugi & Neraca (`QA2-13`).
 */
export default function FinancialCharts({
  timeSeries,
  grossRevenue,
  totalCogs,
  shrinkageLoss,
  operatingExpenses,
  netProfit,
  expenseByCategory,
  inventoryByCategory,
  totalActiveItems,
  lowStockCount,
}: FinancialChartsProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const chartStats = useMemo(() => {
    const safePoints = timeSeries.length > 0 ? timeSeries : [];
    const maxPos = Math.max(
      1,
      ...safePoints.map(p => Math.max(p.revenue, p.cogs + p.opex + p.shrinkage, p.net_profit, 0))
    );
    const minNeg = Math.min(0, ...safePoints.map(p => p.net_profit));
    const span = Math.max(1, maxPos - minNeg);
    return { safePoints, maxPos, minNeg, span };
  }, [timeSeries]);

  const activePoint =
    hoveredIdx !== null && chartStats.safePoints[hoveredIdx]
      ? chartStats.safePoints[hoveredIdx]
      : null;

  const compositionTotal = Math.max(
    1,
    Math.max(0, totalCogs) +
      Math.max(0, shrinkageLoss) +
      Math.max(0, operatingExpenses) +
      Math.max(0, netProfit)
  );

  const maxOpexCat = Math.max(1, ...expenseByCategory.map(e => e.amount));
  const maxInvCat = Math.max(1, ...inventoryByCategory.map(i => i.valuation));
  const healthyItems = Math.max(0, totalActiveItems - lowStockCount);
  const healthyPct =
    totalActiveItems > 0 ? Math.round((healthyItems / totalActiveItems) * 100) : 100;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
      {/* 1. Tren Laba Rugi (Grouped SVG Bar + Net Profit Line) */}
      <section
        aria-label="Grafik Tren Laba Rugi"
        className="xl:col-span-2 bg-surface-container border border-outline-variant rounded-xl p-4 sm:p-5 flex flex-col gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-on-surface flex items-center gap-1.5">
              <BarChart3 size={15} className="text-signal-teal" aria-hidden="true" />
              <span>Grafik Tren Laba Rugi</span>
            </h3>
            <p className="text-[0.6875rem] text-on-surface-variant">
              Perbandingan Omzet, Beban (HPP + OPEX + Susut), dan Laba Bersih per periode
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[0.6875rem] text-on-surface-variant">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-primary" aria-hidden="true" />
              Omzet
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-warning" aria-hidden="true" />
              Total Beban
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-success" aria-hidden="true" />
              Laba Bersih
            </span>
          </div>
        </div>

        {chartStats.safePoints.length === 0 ? (
          <div className="py-10 text-center text-xs text-on-surface-variant">
            Belum ada titik data pada rentang tanggal ini.
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {activePoint ? (
              <div className="rounded-lg border border-outline-variant bg-surface-dim px-3 py-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums">
                <span className="font-sans font-semibold text-on-surface">
                  {activePoint.label} ({activePoint.transactions} trx)
                </span>
                <span className="text-primary">Omzet: {formatFullRp(activePoint.revenue)}</span>
                <span className="text-warning">
                  Beban: {formatFullRp(activePoint.cogs + activePoint.opex + activePoint.shrinkage)}
                </span>
                <span className={activePoint.net_profit < 0 ? 'text-error font-semibold' : 'text-success font-semibold'}>
                  Laba Bersih: {formatFullRp(activePoint.net_profit)}
                </span>
              </div>
            ) : (
              <p className="text-[0.6875rem] text-on-surface-variant">
                Arahkan kursor atau fokus ke batang grafik untuk melihat rincian nominal per titik waktu.
              </p>
            )}

            <div className="w-full overflow-x-auto pb-1">
              {(() => {
                const svgWidth = Math.max(640, chartStats.safePoints.length * 46);
                const svgHeight = 220;
                const padLeft = 52;
                const padRight = 16;
                const padTop = 16;
                const padBottom = 38;
                const innerW = svgWidth - padLeft - padRight;
                const innerH = svgHeight - padTop - padBottom;
                const step = innerW / chartStats.safePoints.length;
                const barW = Math.min(18, Math.max(6, step * 0.34));
                const toY = (val: number) =>
                  padTop + ((chartStats.maxPos - val) / chartStats.span) * innerH;
                const zeroY = toY(0);

                const linePoints = chartStats.safePoints
                  .map((p, idx) => `${padLeft + idx * step + step / 2},${toY(p.net_profit)}`)
                  .join(' ');

                return (
                  <svg
                    viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                    className="w-full h-[220px] min-w-[540px] select-none"
                    role="img"
                    aria-label="Grafik tren omzet, total beban, dan laba bersih"
                  >
                    {[0, 0.5, 1].map(frac => {
                      const val = chartStats.minNeg + chartStats.span * frac;
                      const y = toY(val);
                      return (
                        <g key={frac}>
                          <line
                            x1={padLeft}
                            y1={y}
                            x2={svgWidth - padRight}
                            y2={y}
                            stroke="var(--outline-variant)"
                            strokeDasharray={val === 0 ? undefined : '3 3'}
                            strokeOpacity={val === 0 ? 0.9 : 0.5}
                          />
                          <text
                            x={padLeft - 6}
                            y={y + 4}
                            textAnchor="end"
                            fill="var(--on-surface-variant)"
                            fontSize="10"
                            fontFamily="monospace"
                          >
                            {formatShortRp(val)}
                          </text>
                        </g>
                      );
                    })}

                    {chartStats.safePoints.map((p, idx) => {
                      const centerX = padLeft + idx * step + step / 2;
                      const revTop = toY(p.revenue);
                      const costVal = p.cogs + p.opex + p.shrinkage;
                      const costTop = toY(costVal);
                      const labelSkip =
                        chartStats.safePoints.length > 16 && idx % 2 === 1;
                      return (
                        <g
                          key={p.bucket_start}
                          tabIndex={0}
                          onMouseEnter={() => setHoveredIdx(idx)}
                          onFocus={() => setHoveredIdx(idx)}
                          onMouseLeave={() => setHoveredIdx(null)}
                          onBlur={() => setHoveredIdx(null)}
                          className="cursor-pointer outline-none"
                        >
                          <rect
                            x={padLeft + idx * step}
                            y={padTop}
                            width={step}
                            height={innerH}
                            fill={hoveredIdx === idx ? 'var(--surface-container-high)' : 'transparent'}
                            fillOpacity={hoveredIdx === idx ? 0.5 : 0}
                          />
                          <rect
                            x={centerX - barW - 1}
                            y={Math.min(revTop, zeroY)}
                            width={barW}
                            height={Math.max(1, Math.abs(zeroY - revTop))}
                            rx={2}
                            fill="var(--primary)"
                          />
                          <rect
                            x={centerX + 1}
                            y={Math.min(costTop, zeroY)}
                            width={barW}
                            height={Math.max(1, Math.abs(zeroY - costTop))}
                            rx={2}
                            fill="var(--warning)"
                          />
                          {!labelSkip && (
                            <text
                              x={centerX}
                              y={svgHeight - 14}
                              textAnchor="middle"
                              fill="var(--on-surface-variant)"
                              fontSize="9.5"
                            >
                              {p.label.length > 10 ? `${p.label.slice(0, 9)}…` : p.label}
                            </text>
                          )}
                        </g>
                      );
                    })}

                    <polyline
                      fill="none"
                      stroke="var(--success)"
                      strokeWidth="2.2"
                      points={linePoints}
                    />
                    {chartStats.safePoints.map((p, idx) => {
                      const cx = padLeft + idx * step + step / 2;
                      const cy = toY(p.net_profit);
                      return (
                        <circle
                          key={`pt-${p.bucket_start}`}
                          cx={cx}
                          cy={cy}
                          r={hoveredIdx === idx ? 4.5 : 3}
                          fill={p.net_profit < 0 ? 'var(--error)' : 'var(--success)'}
                          stroke="var(--surface-container)"
                          strokeWidth="1.5"
                        />
                      );
                    })}
                  </svg>
                );
              })()}
            </div>
          </div>
        )}
      </section>

      {/* 2. Komposisi Laba Rugi & OPEX */}
      <section
        aria-label="Komposisi Laba Rugi dan OPEX"
        className="bg-surface-container border border-outline-variant rounded-xl p-4 sm:p-5 flex flex-col gap-3"
      >
        <h3 className="text-sm font-semibold text-on-surface flex items-center gap-1.5">
          <PieChart size={15} className="text-signal-teal" aria-hidden="true" />
          <span>Komposisi Laba Rugi &amp; OPEX</span>
        </h3>

        <div className="flex flex-col gap-1.5">
          <div className="flex justify-between text-xs text-on-surface-variant">
            <span>Alokasi dari Omzet</span>
            <span className="font-mono text-on-surface">{formatFullRp(grossRevenue)}</span>
          </div>
          <div className="w-full h-3 rounded-full bg-surface-container-high overflow-hidden flex gap-0.5">
            {[
              { key: 'cogs', val: Math.max(0, totalCogs), cls: 'bg-warning' },
              { key: 'shrink', val: Math.max(0, shrinkageLoss), cls: 'bg-error' },
              { key: 'opex', val: Math.max(0, operatingExpenses), cls: 'bg-sky-500' },
              { key: 'net', val: Math.max(0, netProfit), cls: 'bg-success' },
            ]
              .filter(s => s.val > 0)
              .map(seg => (
                <div
                  key={seg.key}
                  className={`h-full ${seg.cls}`}
                  style={{ width: `${Math.max(2, (seg.val / compositionTotal) * 100)}%` }}
                />
              ))}
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-[0.6875rem] pt-1">
            <span className="text-on-surface-variant">HPP: <strong className="font-mono text-on-surface">{formatShortRp(totalCogs)}</strong></span>
            <span className="text-on-surface-variant">OPEX: <strong className="font-mono text-on-surface">{formatShortRp(operatingExpenses)}</strong></span>
            <span className="text-on-surface-variant">Susut: <strong className="font-mono text-error">{formatShortRp(shrinkageLoss)}</strong></span>
            <span className="text-on-surface-variant">Laba: <strong className={`font-mono ${netProfit < 0 ? 'text-error' : 'text-success'}`}>{formatShortRp(netProfit)}</strong></span>
          </div>
        </div>

        <div className="pt-2 border-t border-outline-variant/60 flex flex-col gap-2">
          <span className="text-xs font-medium text-on-surface-variant">Rincian Kategori OPEX</span>
          {expenseByCategory.length === 0 ? (
            <p className="text-xs text-on-surface-variant">Belum ada pengeluaran operasional pada periode ini.</p>
          ) : (
            expenseByCategory.slice(0, 6).map(cat => (
              <div key={cat.category} className="flex flex-col gap-1 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="truncate text-on-surface">{cat.category}</span>
                  <span className="font-mono tabular-nums text-on-surface-variant shrink-0">{formatFullRp(cat.amount)}</span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-surface-container-high overflow-hidden">
                  <div
                    className="h-full rounded-full bg-sky-500"
                    style={{ width: `${Math.max(4, (cat.amount / maxOpexCat) * 100)}%` }}
                  />
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* 3. Neraca Persediaan & Kesehatan Stok */}
      <section
        aria-label="Grafik Neraca Persediaan dan Kesehatan Stok"
        className="bg-surface-container border border-outline-variant rounded-xl p-4 sm:p-5 flex flex-col gap-3"
      >
        <h3 className="text-sm font-semibold text-on-surface flex items-center gap-1.5">
          <Layers size={15} className="text-signal-teal" aria-hidden="true" />
          <span>Neraca Persediaan &amp; Kesehatan Stok</span>
        </h3>

        <div className="flex flex-col gap-1.5">
          <div className="flex justify-between text-xs">
            <span className="text-on-surface-variant">Ketersediaan Stok Sehat</span>
            <span className="font-mono font-semibold text-on-surface tabular-nums">
              {healthyPct}% ({healthyItems}/{totalActiveItems} SKU)
            </span>
          </div>
          <div className="w-full h-3 rounded-full bg-surface-container-high overflow-hidden flex">
            <div className="h-full bg-success" style={{ width: `${healthyPct}%` }} />
            <div className="h-full bg-warning" style={{ width: `${Math.max(0, 100 - healthyPct)}%` }} />
          </div>
          <p className="text-[0.6875rem] text-on-surface-variant">
            {lowStockCount > 0
              ? `${lowStockCount} SKU berada di bawah atau menyentuh batas stok minimum.`
              : 'Seluruh SKU aktif berada di atas batas stok minimum.'}
          </p>
        </div>

        <div className="pt-2 border-t border-outline-variant/60 flex flex-col gap-2">
          <span className="text-xs font-medium text-on-surface-variant">Valuasi Persediaan per Kategori</span>
          {inventoryByCategory.length === 0 ? (
            <p className="text-xs text-on-surface-variant">Belum ada persediaan aktif tercatat.</p>
          ) : (
            inventoryByCategory.slice(0, 6).map(cat => (
              <div key={cat.category} className="flex flex-col gap-1 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="truncate text-on-surface">
                    {cat.category}{' '}
                    <span className="text-[0.6875rem] text-on-surface-variant">({cat.item_count} SKU)</span>
                  </span>
                  <span className="font-mono tabular-nums text-on-surface-variant shrink-0">
                    {formatFullRp(cat.valuation)}
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-surface-container-high overflow-hidden">
                  <div
                    className="h-full rounded-full bg-signal-teal"
                    style={{ width: `${Math.max(4, (cat.valuation / maxInvCat) * 100)}%` }}
                  />
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
