import ExcelJS from 'exceljs';
import {
  EXCEL_COLORS,
  EXCEL_FONT_NAME,
  EXCEL_NUM_FMT,
  EXCEL_ROW_HEIGHT,
  applyStatusPill,
  autoFitTableLayout,
  createFahinexWorkbook,
  formatWibDateTime,
  formatWibTime,
  formatWibTimestamp,
  renderKpiStrip,
  renderSectionHeader,
  renderSheetBanner,
  sanitizeExcelText,
  styleDataTable,
  styleTotalRow,
  type ColumnSpec,
  type KpiCardSpec,
} from '@/lib/exports/workbook-theme';
import type { ExportWorkbookMeta } from '@/lib/exports/products-workbook';
import { formatOpexCategoryLabel } from '@/lib/loyalty/whatsapp-receipt';

export interface DailyReportSummaryRecord {
  transaction_count: number;
  gross_revenue: number;
  gross_margin: number;
  cash_revenue: number;
  qris_revenue: number;
  transfer_revenue: number;
}

export interface DailyReportTransactionRecord {
  transaction_code: string;
  created_at: string | Date;
  cashier_name: string | null;
  payment_method: string;
  subtotal: number;
  discount: number;
  total_amount: number;
  status: string;
}

export interface DailyReportProductPerformanceRecord {
  barcode: string;
  name: string;
  category: string;
  unit: string;
  total_qty: number;
  total_revenue: number;
  total_margin: number;
}

export interface ReportShrinkageRecord {
  type: string;
  product_name: string;
  qty: number;
  loss: number;
  created_at?: string | Date | null;
}

export interface ReportExpenseRecord {
  expense_date: string;
  category: string;
  description: string;
  amount: number;
  payment_source?: string | null;
}

export interface DailyReportExpiringRecord {
  barcode: string;
  name: string;
  category: string;
  unit: string;
  stock_qty: number;
  nearest_expiry_date: string | Date;
  days_until_expiry: number;
}

export interface DailyReportPayload {
  date: string;
  summary: DailyReportSummaryRecord;
  transactions: readonly DailyReportTransactionRecord[];
  performance: readonly DailyReportProductPerformanceRecord[];
  netProfit: {
    gross_revenue: number;
    total_cogs: number;
    gross_margin: number;
    shrinkage_loss: number;
    operating_expenses?: number;
    consignment_cost: number;
    net_profit: number;
    shrinkage_details: readonly ReportShrinkageRecord[];
    expense_details?: readonly ReportExpenseRecord[];
  };
  expiringProducts: readonly DailyReportExpiringRecord[];
}

export interface FinancialReportPayload {
  startDate: string;
  endDate: string;
  gross_revenue: number;
  total_cogs: number;
  gross_margin: number;
  total_discounts: number;
  total_transactions: number;
  shrinkage_loss: number;
  unknown_shrinkage_cost_count: number;
  operating_expenses?: number;
  consignment_cost: number;
  net_profit: number;
  payment_methods: ReadonlyArray<{
    payment_method: string;
    total_amount: number;
    count: number;
  }>;
  shrinkage_details: readonly ReportShrinkageRecord[];
  expense_details?: readonly ReportExpenseRecord[];
  balance_sheet: {
    total_inventory_valuation: number;
    total_active_items: number;
    low_stock_count: number;
    total_store_wealth: number;
  };
}

function formatPaymentMethodLabel(method: string): string {
  const map: Record<string, string> = {
    cash: 'Tunai',
    qris: 'QRIS',
    split: 'Gabungan',
    transfer: 'Transfer / EDC',
    debt: 'Bon (Arsip)',
    bon: 'Bon (Arsip)',
  };
  return map[(method || '').toLowerCase()] ?? method;
}

function formatShrinkageTypeLabel(type: string): string {
  const map: Record<string, string> = {
    damaged: 'Rusak',
    expired: 'Kedaluwarsa',
    stolen: 'Hilang',
  };
  return map[(type || '').toLowerCase()] ?? type;
}

const TX_COLUMNS: readonly ColumnSpec[] = [
  { header: 'No.', minWidth: 7, maxWidth: 10, align: 'center', numFmt: EXCEL_NUM_FMT.INT, secondary: true },
  { header: 'Kode Transaksi', minWidth: 22, maxWidth: 32, align: 'left', numFmt: EXCEL_NUM_FMT.TEXT },
  { header: 'Jam (WIB)', minWidth: 13, maxWidth: 16, align: 'center', numFmt: EXCEL_NUM_FMT.TEXT, secondary: true },
  { header: 'Kasir', minWidth: 18, maxWidth: 30, align: 'left', wrapText: true },
  { header: 'Metode Bayar', minWidth: 17, maxWidth: 22, align: 'center' },
  { header: 'Subtotal', minWidth: 17, maxWidth: 26, align: 'right', numFmt: EXCEL_NUM_FMT.IDR },
  { header: 'Diskon', minWidth: 15, maxWidth: 24, align: 'right', numFmt: EXCEL_NUM_FMT.IDR, secondary: true },
  { header: 'Total Bayar', minWidth: 18, maxWidth: 28, align: 'right', numFmt: EXCEL_NUM_FMT.IDR },
  { header: 'Status', minWidth: 14, maxWidth: 18, align: 'center' },
];

const PERF_COLUMNS: readonly ColumnSpec[] = [
  { header: 'No.', minWidth: 7, maxWidth: 10, align: 'center', numFmt: EXCEL_NUM_FMT.INT, secondary: true },
  { header: 'Barcode', minWidth: 18, maxWidth: 32, align: 'left', numFmt: EXCEL_NUM_FMT.TEXT },
  { header: 'Nama Produk', minWidth: 28, maxWidth: 56, align: 'left', wrapText: true },
  { header: 'Kategori', minWidth: 16, maxWidth: 30, align: 'left', wrapText: true },
  { header: 'Qty Terjual', minWidth: 15, maxWidth: 19, align: 'right', numFmt: EXCEL_NUM_FMT.INT },
  { header: 'Satuan', minWidth: 11, maxWidth: 16, align: 'center', secondary: true },
  { header: 'Omzet', minWidth: 18, maxWidth: 28, align: 'right', numFmt: EXCEL_NUM_FMT.IDR },
  { header: 'Estimasi Laba', minWidth: 18, maxWidth: 28, align: 'right', numFmt: EXCEL_NUM_FMT.IDR },
  { header: 'Margin %', minWidth: 13, maxWidth: 16, align: 'right', numFmt: EXCEL_NUM_FMT.PCT },
];

const EXPIRING_COLUMNS: readonly ColumnSpec[] = [
  { header: 'No.', minWidth: 7, maxWidth: 10, align: 'center', numFmt: EXCEL_NUM_FMT.INT, secondary: true },
  { header: 'Barcode', minWidth: 18, maxWidth: 32, align: 'left', numFmt: EXCEL_NUM_FMT.TEXT },
  { header: 'Nama Produk', minWidth: 28, maxWidth: 56, align: 'left', wrapText: true },
  { header: 'Kategori', minWidth: 16, maxWidth: 30, align: 'left', wrapText: true },
  { header: 'Stok', minWidth: 11, maxWidth: 16, align: 'right', numFmt: EXCEL_NUM_FMT.INT },
  { header: 'Satuan', minWidth: 11, maxWidth: 16, align: 'center', secondary: true },
  { header: 'Tgl Kedaluwarsa', minWidth: 18, maxWidth: 22, align: 'center', numFmt: EXCEL_NUM_FMT.TEXT },
  { header: 'Status', minWidth: 17, maxWidth: 22, align: 'center' },
];

const SHRINKAGE_COLUMNS: readonly ColumnSpec[] = [
  { header: 'No.', minWidth: 7, maxWidth: 10, align: 'center', numFmt: EXCEL_NUM_FMT.INT, secondary: true },
  { header: 'Tanggal (WIB)', minWidth: 22, maxWidth: 26, align: 'center', numFmt: EXCEL_NUM_FMT.TEXT, secondary: true },
  { header: 'Nama Produk', minWidth: 28, maxWidth: 56, align: 'left', wrapText: true },
  { header: 'Kategori Kerugian', minWidth: 20, maxWidth: 26, align: 'center' },
  { header: 'Qty', minWidth: 11, maxWidth: 16, align: 'right', numFmt: EXCEL_NUM_FMT.INT },
  { header: 'Estimasi Kerugian', minWidth: 21, maxWidth: 28, align: 'right', numFmt: EXCEL_NUM_FMT.IDR_ACCOUNTING },
];

const PAYMENT_BREAKDOWN_COLUMNS: readonly ColumnSpec[] = [
  { header: 'No.', minWidth: 7, maxWidth: 10, align: 'center', numFmt: EXCEL_NUM_FMT.INT, secondary: true },
  { header: 'Metode Pembayaran', minWidth: 24, maxWidth: 34, align: 'left' },
  { header: 'Jumlah Transaksi', minWidth: 19, maxWidth: 24, align: 'right', numFmt: EXCEL_NUM_FMT.INT },
  { header: 'Total Nominal', minWidth: 20, maxWidth: 28, align: 'right', numFmt: EXCEL_NUM_FMT.IDR },
  { header: 'Porsi (%)', minWidth: 14, maxWidth: 18, align: 'right', numFmt: EXCEL_NUM_FMT.PCT },
];

const EXPENSE_COLUMNS: readonly ColumnSpec[] = [
  { header: 'No.', minWidth: 7, maxWidth: 10, align: 'center', numFmt: EXCEL_NUM_FMT.INT, secondary: true },
  { header: 'Tanggal', minWidth: 16, maxWidth: 20, align: 'center', numFmt: EXCEL_NUM_FMT.TEXT, secondary: true },
  { header: 'Kategori Biaya', minWidth: 24, maxWidth: 30, align: 'left' },
  { header: 'Keterangan', minWidth: 32, maxWidth: 56, align: 'left', wrapText: true },
  { header: 'Sumber Kas', minWidth: 16, maxWidth: 22, align: 'center' },
  { header: 'Nominal (IDR)', minWidth: 21, maxWidth: 28, align: 'right', numFmt: EXCEL_NUM_FMT.IDR_ACCOUNTING },
];

interface StatementLine {
  kind: 'section' | 'item' | 'subtotal' | 'total' | 'note';
  label: string;
  amount?: number;
  pctOfRevenue?: number | null;
  note?: string;
}

function renderAccountingStatementSheet(
  ws: ExcelJS.Worksheet,
  startRow: number,
  lines: readonly StatementLine[],
  fitOpts?: {
    kpiStartRow?: number;
    kpiCards?: readonly KpiCardSpec[];
    bannerSubtitle?: string;
  }
): number {
  const columns: readonly ColumnSpec[] = [
    { header: 'Komponen Laporan', minWidth: 38, maxWidth: 58, align: 'left', wrapText: true },
    { header: 'Jumlah (IDR)', minWidth: 21, maxWidth: 28, align: 'right', numFmt: EXCEL_NUM_FMT.IDR_ACCOUNTING },
    { header: '% Omzet', minWidth: 15, maxWidth: 20, align: 'right', numFmt: EXCEL_NUM_FMT.PCT },
    { header: 'Keterangan', minWidth: 36, maxWidth: 58, align: 'left', wrapText: true, secondary: true },
  ];

  const headerRow = ws.getRow(startRow);
  headerRow.height = EXCEL_ROW_HEIGHT.HEADER;
  columns.forEach((col, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = col.header;
    cell.font = {
      name: EXCEL_FONT_NAME,
      size: 10.5,
      bold: true,
      color: { argb: EXCEL_COLORS.HEADER_TEXT },
    };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: EXCEL_COLORS.HEADER_BG },
    };
    cell.alignment = { vertical: 'middle', horizontal: col.align };
    cell.border = {
      bottom: { style: 'medium', color: { argb: EXCEL_COLORS.BORDER_STRONG } },
    };
  });

  let r = startRow + 1;
  let zebraCounter = 0;

  for (const line of lines) {
    if (line.kind === 'section') {
      r = renderSectionHeader(ws, r, line.label, columns.length);
      zebraCounter = 0;
      continue;
    }

    if (line.kind === 'note') {
      ws.mergeCells(`A${r}:D${r}`);
      const c = ws.getCell(`A${r}`);
      c.value = sanitizeExcelText(line.label);
      c.font = {
        name: EXCEL_FONT_NAME,
        size: 9.5,
        italic: true,
        color: { argb: EXCEL_COLORS.INK_SECONDARY },
      };
      c.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true, indent: 1 };
      ws.getRow(r).height = 22;
      r++;
      continue;
    }

    const row = ws.getRow(r);
    row.getCell(1).value = sanitizeExcelText(line.label);
    if (line.amount !== undefined) {
      row.getCell(2).value = Math.round(line.amount);
    }
    if (line.pctOfRevenue !== undefined && line.pctOfRevenue !== null) {
      row.getCell(3).value = line.pctOfRevenue;
    }
    row.getCell(4).value = sanitizeExcelText(line.note || '');

    if (line.kind === 'total') {
      styleTotalRow(row, columns);
      if (line.amount !== undefined && line.amount < 0) {
        row.getCell(2).font = {
          name: EXCEL_FONT_NAME,
          size: 11,
          bold: true,
          color: { argb: EXCEL_COLORS.STATUS_DANGER_TEXT },
        };
      }
    } else if (line.kind === 'subtotal') {
      row.height = EXCEL_ROW_HEIGHT.DATA + 2;
      columns.forEach((col, i) => {
        const cell = row.getCell(i + 1);
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: EXCEL_COLORS.KPI_BG },
        };
        cell.font = {
          name: EXCEL_FONT_NAME,
          size: 10.5,
          bold: true,
          color: { argb: EXCEL_COLORS.TOTAL_TEXT },
        };
        cell.alignment = { vertical: 'middle', horizontal: col.align, wrapText: Boolean(col.wrapText) };
        if (col.numFmt && cell.value !== null && cell.value !== undefined && cell.value !== '') {
          cell.numFmt = col.numFmt;
        }
        cell.border = {
          top: { style: 'thin', color: { argb: EXCEL_COLORS.KPI_BORDER } },
          bottom: { style: 'thin', color: { argb: EXCEL_COLORS.BORDER_STRONG } },
        };
      });
    } else {
      row.height = EXCEL_ROW_HEIGHT.DATA;
      const bg = zebraCounter % 2 === 1 ? EXCEL_COLORS.ZEBRA_EVEN : EXCEL_COLORS.ZEBRA_ODD;
      zebraCounter++;
      columns.forEach((col, i) => {
        const cell = row.getCell(i + 1);
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
        cell.font = {
          name: EXCEL_FONT_NAME,
          size: 10.5,
          color: { argb: col.secondary ? EXCEL_COLORS.INK_SECONDARY : EXCEL_COLORS.INK_PRIMARY },
        };
        cell.alignment = {
          vertical: 'middle',
          horizontal: col.align,
          indent: i === 0 ? 1 : 0,
          wrapText: Boolean(col.wrapText),
        };
        if (col.numFmt && cell.value !== null && cell.value !== undefined && cell.value !== '') {
          cell.numFmt = col.numFmt;
        }
        cell.border = {
          bottom: { style: 'thin', color: { argb: EXCEL_COLORS.BORDER_ROW } },
        };
      });
    }
    r++;
  }

  autoFitTableLayout(ws, {
    columns,
    headerRow: startRow,
    firstDataRow: startRow + 1,
    lastDataRow: r - 1,
    kpiStartRow: fitOpts?.kpiStartRow,
    kpiCards: fitOpts?.kpiCards,
    bannerSubtitle: fitOpts?.bannerSubtitle,
    hasAutoFilter: false,
  });

  ws.views = [{ state: 'frozen', ySplit: startRow, showGridLines: false }];
  ws.pageSetup = {
    paperSize: 9,
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printTitlesRow: `1:${startRow}`,
    margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.25, footer: 0.25 },
  };
  return r;
}

/**
 * Builds an ergonomic 4-sheet daily POS report workbook:
 * 1. `Ringkasan & Transaksi` (all daily sales, frozen KPI strip, AutoFilter)
 * 2. `Performa Produk` (per-SKU qty, revenue, margin)
 * 3. `Laba Rugi & Penyusutan` (operational P&L + shrinkage breakdown)
 * 4. `Stok Mendekati Expired` (expiry triage with pastel warning/danger pills)
 */
export function buildDailyReportWorkbook(
  meta: ExportWorkbookMeta,
  payload: DailyReportPayload
): ExcelJS.Workbook {
  const now = meta.generatedAt ?? new Date();
  const wb = createFahinexWorkbook(`Laporan Harian POS — ${meta.storeName} (${payload.date})`);
  const branchLabel =
    meta.outletName && meta.outletName !== meta.storeName ? `Cabang: ${meta.outletName}  •  ` : '';

  // ── Sheet 1: Ringkasan & Transaksi ────────────────────────────────────────
  const wsTx = wb.addWorksheet('Ringkasan & Transaksi', {
    properties: { tabColor: { argb: EXCEL_COLORS.BANNER_BG } },
  });

  let txCursor = renderSheetBanner(wsTx, {
    title: `Laporan Harian POS — ${meta.storeName}`,
    subtitle: `${branchLabel}Tanggal: ${payload.date} (WIB)  •  Diekspor: ${formatWibTimestamp(now)}`,
    colCount: TX_COLUMNS.length,
  });

  const marginPct =
    payload.summary.gross_revenue > 0
      ? payload.summary.gross_margin / payload.summary.gross_revenue
      : 0;

  txCursor = renderKpiStrip(wsTx, txCursor, [
    {
      label: 'TOTAL TRANSAKSI',
      value: payload.summary.transaction_count,
      numFmt: EXCEL_NUM_FMT.INT,
      startCol: 1,
      endCol: 2,
    },
    {
      label: 'OMZET KOTOR',
      value: Math.round(payload.summary.gross_revenue),
      numFmt: EXCEL_NUM_FMT.IDR,
      startCol: 3,
      endCol: 4,
    },
    {
      label: 'LABA KOTOR (MARGIN)',
      value: Math.round(payload.summary.gross_margin),
      numFmt: EXCEL_NUM_FMT.IDR,
      tone: payload.summary.gross_margin >= 0 ? 'success' : 'danger',
      startCol: 5,
      endCol: 7,
    },
    {
      label: 'MARGIN RATA-RATA',
      value: marginPct,
      numFmt: EXCEL_NUM_FMT.PCT,
      startCol: 8,
      endCol: 9,
    },
  ]);

  // Compact payment mix row right above the transaction list
  txCursor = renderKpiStrip(wsTx, txCursor, [
    {
      label: 'TUNAI (CASH)',
      value: Math.round(payload.summary.cash_revenue),
      numFmt: EXCEL_NUM_FMT.IDR,
      startCol: 1,
      endCol: 3,
    },
    {
      label: 'QRIS',
      value: Math.round(payload.summary.qris_revenue),
      numFmt: EXCEL_NUM_FMT.IDR,
      startCol: 4,
      endCol: 6,
    },
    {
      label: 'TRANSFER / EDC',
      value: Math.round(payload.summary.transfer_revenue),
      numFmt: EXCEL_NUM_FMT.IDR,
      startCol: 7,
      endCol: 9,
    },
  ]);

  const txHeaderRow = txCursor;
  const txFirstRow = txHeaderRow + 1;
  const txLastRow =
    payload.transactions.length > 0 ? txFirstRow + payload.transactions.length - 1 : txFirstRow - 1;
  const txCustomCells = new Set<string>();

  if (payload.transactions.length === 0) {
    wsTx.mergeCells(`A${txFirstRow}:I${txFirstRow}`);
    const c = wsTx.getCell(`A${txFirstRow}`);
    c.value = `Belum ada transaksi selesai pada tanggal ${payload.date}.`;
    c.alignment = { vertical: 'middle', horizontal: 'center' };
    c.font = { name: EXCEL_FONT_NAME, size: 10.5, italic: true, color: { argb: EXCEL_COLORS.INK_SECONDARY } };
    wsTx.getRow(txFirstRow).height = 30;
  } else {
    payload.transactions.forEach((tx, idx) => {
      const r = txFirstRow + idx;
      const row = wsTx.getRow(r);
      row.getCell(1).value = idx + 1;
      row.getCell(2).value = sanitizeExcelText(tx.transaction_code);
      row.getCell(3).value = formatWibTime(tx.created_at);
      row.getCell(4).value = sanitizeExcelText(tx.cashier_name || 'Kasir');
      row.getCell(5).value = formatPaymentMethodLabel(tx.payment_method);
      row.getCell(6).value = Math.round(Number(tx.subtotal) || 0);
      row.getCell(7).value = Math.round(Number(tx.discount) || 0);
      row.getCell(8).value = Math.round(Number(tx.total_amount) || 0);
      row.getCell(9).value = tx.status === 'completed' ? 'Selesai' : sanitizeExcelText(tx.status);

      applyStatusPill(row.getCell(9), tx.status === 'completed' ? 'success' : 'neutral');
      txCustomCells.add(`${r}:9`);
    });
  }

  let txTotalRowIdx: number | undefined;
  if (payload.transactions.length > 0) {
    txTotalRowIdx = txLastRow + 1;
    const totalRow = wsTx.getRow(txTotalRowIdx);
    const sumSubtotal = payload.transactions.reduce((acc, t) => acc + Math.round(Number(t.subtotal) || 0), 0);
    const sumDiscount = payload.transactions.reduce((acc, t) => acc + Math.round(Number(t.discount) || 0), 0);
    const sumTotal = payload.transactions.reduce((acc, t) => acc + Math.round(Number(t.total_amount) || 0), 0);
    totalRow.getCell(2).value = `TOTAL (${payload.transactions.length.toLocaleString('id-ID')} Transaksi)`;
    totalRow.getCell(6).value = { formula: `SUBTOTAL(109,F${txFirstRow}:F${txLastRow})`, result: sumSubtotal };
    totalRow.getCell(7).value = { formula: `SUBTOTAL(109,G${txFirstRow}:G${txLastRow})`, result: sumDiscount };
    totalRow.getCell(8).value = { formula: `SUBTOTAL(109,H${txFirstRow}:H${txLastRow})`, result: sumTotal };
    styleTotalRow(totalRow, TX_COLUMNS);
  }

  styleDataTable(wsTx, {
    headerRow: txHeaderRow,
    firstDataRow: txFirstRow,
    lastDataRow: txLastRow,
    totalRow: txTotalRowIdx,
    columns: TX_COLUMNS,
    freeze: true,
    autoFilter: payload.transactions.length > 0,
    showGridLines: false,
    landscape: true,
    preserveCustomCellStyles: (r, c) => txCustomCells.has(`${r}:${c}`),
  });

  // ── Sheet 2: Performa Produk ──────────────────────────────────────────────
  const wsPerf = wb.addWorksheet('Performa Produk', {
    properties: { tabColor: { argb: EXCEL_COLORS.HEADER_BG } },
  });

  let perfCursor = renderSheetBanner(wsPerf, {
    title: `Performa Penjualan per Produk — ${meta.storeName}`,
    subtitle: `${branchLabel}Tanggal: ${payload.date} (WIB)  •  Produk Terjual: ${payload.performance.length} SKU`,
    colCount: PERF_COLUMNS.length,
  });

  const perfHeaderRow = perfCursor + 3;
  const perfFirstRow = perfHeaderRow + 1;
  const perfLastRow =
    payload.performance.length > 0 ? perfFirstRow + payload.performance.length - 1 : perfFirstRow - 1;

  const totalPerfQty = payload.performance.reduce((a, p) => a + Math.round(Number(p.total_qty) || 0), 0);
  const totalPerfRev = payload.performance.reduce((a, p) => a + Math.round(Number(p.total_revenue) || 0), 0);
  const totalPerfMargin = payload.performance.reduce((a, p) => a + Math.round(Number(p.total_margin) || 0), 0);

  perfCursor = renderKpiStrip(wsPerf, perfCursor, [
    {
      label: 'SKU TERJUAL',
      value:
        payload.performance.length > 0
          ? { formula: `SUBTOTAL(103,C${perfFirstRow}:C${perfLastRow})`, result: payload.performance.length }
          : 0,
      numFmt: EXCEL_NUM_FMT.INT,
      startCol: 1,
      endCol: 3,
    },
    {
      label: 'TOTAL QTY TERJUAL',
      value:
        payload.performance.length > 0
          ? { formula: `SUBTOTAL(109,E${perfFirstRow}:E${perfLastRow})`, result: totalPerfQty }
          : 0,
      numFmt: EXCEL_NUM_FMT.INT,
      startCol: 4,
      endCol: 5,
    },
    {
      label: 'TOTAL OMZET PRODUK',
      value:
        payload.performance.length > 0
          ? { formula: `SUBTOTAL(109,G${perfFirstRow}:G${perfLastRow})`, result: totalPerfRev }
          : 0,
      numFmt: EXCEL_NUM_FMT.IDR,
      startCol: 6,
      endCol: 7,
    },
    {
      label: 'TOTAL ESTIMASI LABA',
      value:
        payload.performance.length > 0
          ? { formula: `SUBTOTAL(109,H${perfFirstRow}:H${perfLastRow})`, result: totalPerfMargin }
          : 0,
      numFmt: EXCEL_NUM_FMT.IDR,
      tone: totalPerfMargin >= 0 ? 'success' : 'danger',
      startCol: 8,
      endCol: 9,
    },
  ]);

  if (payload.performance.length === 0) {
    wsPerf.mergeCells(`A${perfFirstRow}:I${perfFirstRow}`);
    const c = wsPerf.getCell(`A${perfFirstRow}`);
    c.value = `Belum ada penjualan produk pada tanggal ${payload.date}.`;
    c.alignment = { vertical: 'middle', horizontal: 'center' };
    c.font = { name: EXCEL_FONT_NAME, size: 10.5, italic: true, color: { argb: EXCEL_COLORS.INK_SECONDARY } };
    wsPerf.getRow(perfFirstRow).height = 30;
  } else {
    payload.performance.forEach((p, idx) => {
      const r = perfFirstRow + idx;
      const row = wsPerf.getRow(r);
      const rev = Math.round(Number(p.total_revenue) || 0);
      const mgn = Math.round(Number(p.total_margin) || 0);
      row.getCell(1).value = idx + 1;
      row.getCell(2).value = sanitizeExcelText(p.barcode);
      row.getCell(3).value = sanitizeExcelText(p.name);
      row.getCell(4).value = sanitizeExcelText(p.category || 'Lainnya');
      row.getCell(5).value = Math.round(Number(p.total_qty) || 0);
      row.getCell(6).value = sanitizeExcelText(p.unit || 'pcs');
      row.getCell(7).value = rev;
      row.getCell(8).value = mgn;
      row.getCell(9).value = {
        formula: `IF(G${r}>0,H${r}/G${r},0)`,
        result: rev > 0 ? mgn / rev : 0,
      };
    });
  }

  let perfTotalRowIdx: number | undefined;
  if (payload.performance.length > 0) {
    perfTotalRowIdx = perfLastRow + 1;
    const totalRow = wsPerf.getRow(perfTotalRowIdx);
    totalRow.getCell(3).value = 'TOTAL PERFORMA PRODUK';
    totalRow.getCell(5).value = { formula: `SUBTOTAL(109,E${perfFirstRow}:E${perfLastRow})`, result: totalPerfQty };
    totalRow.getCell(7).value = { formula: `SUBTOTAL(109,G${perfFirstRow}:G${perfLastRow})`, result: totalPerfRev };
    totalRow.getCell(8).value = { formula: `SUBTOTAL(109,H${perfFirstRow}:H${perfLastRow})`, result: totalPerfMargin };
    totalRow.getCell(9).value = totalPerfRev > 0 ? totalPerfMargin / totalPerfRev : 0;
    styleTotalRow(totalRow, PERF_COLUMNS);
  }

  styleDataTable(wsPerf, {
    headerRow: perfCursor,
    firstDataRow: perfFirstRow,
    lastDataRow: perfLastRow,
    totalRow: perfTotalRowIdx,
    columns: PERF_COLUMNS,
    freeze: true,
    autoFilter: payload.performance.length > 0,
    showGridLines: false,
    landscape: true,
  });

  // ── Sheet 3: Laba Rugi & Penyusutan ───────────────────────────────────────
  const wsPnl = wb.addWorksheet('Laba Rugi & Penyusutan', {
    properties: { tabColor: { argb: EXCEL_COLORS.BANNER_ACCENT } },
  });

  const pnlStartRow = renderSheetBanner(wsPnl, {
    title: `Laba Rugi Operasional Harian — ${meta.storeName}`,
    subtitle: `${branchLabel}Tanggal: ${payload.date} (WIB)  •  Diekspor: ${formatWibTimestamp(now)}`,
    colCount: 4,
  });

  const revBase = payload.netProfit.gross_revenue;
  const pctOf = (v: number) => (revBase > 0 ? v / revBase : 0);

  const dailyOpex = Number(payload.netProfit.operating_expenses || 0);
  let nextPnlRow = renderAccountingStatementSheet(wsPnl, pnlStartRow, [
    { kind: 'section', label: 'A. Rincian Laba Rugi Operasional Harian' },
    { kind: 'item', label: '1. Penjualan Kotor (Setelah Diskon & Reward)', amount: payload.netProfit.gross_revenue, pctOfRevenue: revBase > 0 ? 1 : 0 },
    { kind: 'item', label: '2. Harga Pokok Penjualan (HPP / COGS)', amount: -payload.netProfit.total_cogs, pctOfRevenue: -pctOf(payload.netProfit.total_cogs), note: 'Beban modal produk terjual' },
    { kind: 'subtotal', label: '3. Laba Kotor Ritel (Gross Margin)', amount: payload.netProfit.gross_margin, pctOfRevenue: pctOf(payload.netProfit.gross_margin) },
    { kind: 'item', label: '4. Beban Penyusutan (Rusak / Kedaluwarsa / Hilang)', amount: -payload.netProfit.shrinkage_loss, pctOfRevenue: -pctOf(payload.netProfit.shrinkage_loss) },
    { kind: 'item', label: '5. Biaya Operasional (OPEX)', amount: -dailyOpex, pctOfRevenue: -pctOf(dailyOpex), note: 'Listrik, sewa, gaji, kemasan & biaya umum harian' },
    { kind: 'total', label: 'LABA BERSIH HARIAN TERCATAT', amount: payload.netProfit.net_profit, pctOfRevenue: pctOf(payload.netProfit.net_profit), note: 'Sudah termasuk HPP, penyusutan, dan OPEX tercatat' },
    { kind: 'section', label: 'B. Informasi Arus Kas Konsinyasi' },
    { kind: 'item', label: 'Setoran Konsinyasi Dibayar Hari Ini', amount: payload.netProfit.consignment_cost, pctOfRevenue: null, note: 'Informasi arus kas; HPP konsinyasi sudah masuk baris HPP di atas' },
  ]);

  if (payload.netProfit.shrinkage_details.length > 0) {
    wsPnl.getRow(nextPnlRow).height = EXCEL_ROW_HEIGHT.SPACER;
    nextPnlRow++;
    nextPnlRow = renderSectionHeader(wsPnl, nextPnlRow, 'C. Rincian Barang Rusak / Kedaluwarsa / Hilang', 4);
    const shrinkCols: readonly ColumnSpec[] = [
      { header: 'Nama Produk', minWidth: 34, maxWidth: 46, align: 'left', wrapText: true },
      { header: 'Estimasi Kerugian', minWidth: 20, maxWidth: 24, align: 'right', numFmt: EXCEL_NUM_FMT.IDR_ACCOUNTING },
      { header: 'Qty', minWidth: 11, maxWidth: 14, align: 'right', numFmt: EXCEL_NUM_FMT.INT },
      { header: 'Kategori Kerugian', minWidth: 20, maxWidth: 26, align: 'center' },
    ];
    const shrinkFirst = nextPnlRow + 1;
    payload.netProfit.shrinkage_details.forEach((s, idx) => {
      const row = wsPnl.getRow(shrinkFirst + idx);
      row.getCell(1).value = sanitizeExcelText(s.product_name);
      row.getCell(2).value = -Math.abs(Math.round(Number(s.loss) || 0));
      row.getCell(3).value = Math.round(Number(s.qty) || 0);
      row.getCell(4).value = formatShrinkageTypeLabel(s.type);
    });
    styleDataTable(wsPnl, {
      headerRow: nextPnlRow,
      firstDataRow: shrinkFirst,
      lastDataRow: shrinkFirst + payload.netProfit.shrinkage_details.length - 1,
      columns: shrinkCols,
      freeze: false,
      autoFilter: false,
      showGridLines: false,
      landscape: true,
    });
    // Preserve top statement freeze
    wsPnl.views = [{ state: 'frozen', ySplit: pnlStartRow, showGridLines: false }];
  }

  // ── Sheet 4: Stok Mendekati Expired ───────────────────────────────────────
  const wsExp = wb.addWorksheet('Stok Mendekati Expired', {
    properties: { tabColor: { argb: EXCEL_COLORS.STATUS_WARNING_TEXT } },
  });

  const expHeaderRow = renderSheetBanner(wsExp, {
    title: `Pantauan Stok Mendekati Kedaluwarsa — ${meta.storeName}`,
    subtitle: `${branchLabel}Ambang Pantauan: ≤ 7 Hari  •  Diekspor: ${formatWibTimestamp(now)}`,
    colCount: EXPIRING_COLUMNS.length,
  });

  const expFirstRow = expHeaderRow + 1;
  const expLastRow =
    payload.expiringProducts.length > 0 ? expFirstRow + payload.expiringProducts.length - 1 : expFirstRow - 1;
  const expCustomCells = new Set<string>();

  if (payload.expiringProducts.length === 0) {
    wsExp.mergeCells(`A${expFirstRow}:H${expFirstRow}`);
    const c = wsExp.getCell(`A${expFirstRow}`);
    c.value = 'Tidak ada stok produk yang kedaluwarsa dalam 7 hari ke depan.';
    c.alignment = { vertical: 'middle', horizontal: 'center' };
    c.font = { name: EXCEL_FONT_NAME, size: 10.5, italic: true, color: { argb: EXCEL_COLORS.STATUS_SUCCESS_TEXT } };
    wsExp.getRow(expFirstRow).height = 30;
  } else {
    payload.expiringProducts.forEach((p, idx) => {
      const r = expFirstRow + idx;
      const row = wsExp.getRow(r);
      const days = Math.round(Number(p.days_until_expiry) || 0);
      const expDate =
        p.nearest_expiry_date instanceof Date
          ? p.nearest_expiry_date.toISOString().slice(0, 10)
          : String(p.nearest_expiry_date || '').slice(0, 10);

      const statusText =
        days < 0 ? `Lewat ${Math.abs(days)} Hari` : days === 0 ? 'Hari Ini' : `Sisa ${days} Hari`;

      row.getCell(1).value = idx + 1;
      row.getCell(2).value = sanitizeExcelText(p.barcode);
      row.getCell(3).value = sanitizeExcelText(p.name);
      row.getCell(4).value = sanitizeExcelText(p.category || 'Lainnya');
      row.getCell(5).value = Math.round(Number(p.stock_qty) || 0);
      row.getCell(6).value = sanitizeExcelText(p.unit || 'pcs');
      row.getCell(7).value = expDate;
      row.getCell(8).value = statusText;

      applyStatusPill(row.getCell(8), days <= 0 ? 'danger' : 'warning');
      expCustomCells.add(`${r}:8`);
    });
  }

  styleDataTable(wsExp, {
    headerRow: expHeaderRow,
    firstDataRow: expFirstRow,
    lastDataRow: expLastRow,
    columns: EXPIRING_COLUMNS,
    freeze: true,
    autoFilter: payload.expiringProducts.length > 0,
    showGridLines: false,
    landscape: true,
    preserveCustomCellStyles: (r, c) => expCustomCells.has(`${r}:${c}`),
  });

  return wb;
}

/**
 * Builds an ergonomic 4-sheet financial accounting & P&L workbook:
 * 1. `Laba Rugi & Neraca`
 * 2. `Rincian Pembayaran`
 * 3. `Rincian Kerugian Stok`
 * 4. `Rincian Biaya Operasional`
 */
export function buildFinancialReportWorkbook(
  meta: ExportWorkbookMeta,
  data: FinancialReportPayload
): ExcelJS.Workbook {
  const now = meta.generatedAt ?? new Date();
  const wb = createFahinexWorkbook(
    `Laporan Keuangan — ${meta.storeName} (${data.startDate} s/d ${data.endDate})`
  );
  const branchLabel =
    meta.outletName && meta.outletName !== meta.storeName ? `Cabang: ${meta.outletName}  •  ` : '';

  // ── Sheet 1: Laba Rugi & Neraca ───────────────────────────────────────────
  const ws = wb.addWorksheet('Laba Rugi & Neraca', {
    properties: { tabColor: { argb: EXCEL_COLORS.BANNER_BG } },
  });

  const finSubtitle = `${branchLabel}Periode: ${data.startDate} s/d ${data.endDate} (WIB)  •  Diekspor: ${formatWibTimestamp(now)}`;
  let cursor = renderSheetBanner(ws, {
    title: `Laporan Akuntansi & Laba Rugi — ${meta.storeName}`,
    subtitle: finSubtitle,
    colCount: 4,
  });

  const finKpiStartRow = cursor;
  const netMarginPct = data.gross_revenue > 0 ? data.net_profit / data.gross_revenue : 0;
  const finKpiCards: KpiCardSpec[] = [
    {
      label: `OMZET PENJUALAN (${data.total_transactions.toLocaleString('id-ID')} TRX)`,
      value: Math.round(data.gross_revenue),
      numFmt: EXCEL_NUM_FMT.IDR,
      startCol: 1,
      endCol: 1,
    },
    {
      label: 'LABA OPERASIONAL',
      value: Math.round(data.net_profit),
      numFmt: EXCEL_NUM_FMT.IDR,
      tone: data.net_profit >= 0 ? 'success' : 'danger',
      startCol: 2,
      endCol: 2,
    },
    {
      label: 'MARGIN BERSIH',
      value: netMarginPct,
      numFmt: EXCEL_NUM_FMT.PCT,
      tone: data.net_profit >= 0 ? 'success' : 'danger',
      startCol: 3,
      endCol: 3,
    },
    {
      label: `NILAI ASET STOK (${data.balance_sheet.total_active_items.toLocaleString('id-ID')} SKU)`,
      value: Math.round(data.balance_sheet.total_inventory_valuation),
      numFmt: EXCEL_NUM_FMT.IDR,
      startCol: 4,
      endCol: 4,
    },
  ];
  cursor = renderKpiStrip(ws, finKpiStartRow, finKpiCards);

  const pct = (v: number) => (data.gross_revenue > 0 ? v / data.gross_revenue : 0);
  const opexTotal = Number(data.operating_expenses || 0);
  const expenseDetails = data.expense_details || [];
  const statementLines: StatementLine[] = [
    { kind: 'section', label: 'A. Laporan Laba Rugi & Pengeluaran Operasional' },
    {
      kind: 'item',
      label: '1. Pendapatan Penjualan Ritel (Bersih Setelah Diskon & Reward)',
      amount: data.gross_revenue,
      pctOfRevenue: data.gross_revenue > 0 ? 1 : 0,
      note:
        data.total_discounts > 0
          ? `Termasuk diskon & reward stempel Rp ${Math.round(data.total_discounts).toLocaleString('id-ID')}`
          : `${data.total_transactions.toLocaleString('id-ID')} transaksi selesai`,
    },
    {
      kind: 'item',
      label: '2. Harga Pokok Penjualan (HPP / COGS)',
      amount: -data.total_cogs,
      pctOfRevenue: -pct(data.total_cogs),
      note: 'Modal barang terjual + bagian konsinyasi',
    },
    {
      kind: 'subtotal',
      label: '3. Laba Kotor Ritel (Gross Margin)',
      amount: data.gross_margin,
      pctOfRevenue: pct(data.gross_margin),
    },
    {
      kind: 'item',
      label: '4. Beban Kerugian Stok (Rusak / Kedaluwarsa / Hilang)',
      amount: -data.shrinkage_loss,
      pctOfRevenue: -pct(data.shrinkage_loss),
      note:
        data.unknown_shrinkage_cost_count > 0
          ? `${data.unknown_shrinkage_cost_count} mutasi lama tanpa harga modal belum terhitung`
          : 'Tercatat otomatis dari mutasi penyesuaian stok',
    },
    {
      kind: 'item',
      label: '5. Biaya Operasional (OPEX — Listrik, Sewa, Gaji, dll.)',
      amount: -opexTotal,
      pctOfRevenue: -pct(opexTotal),
      note:
        expenseDetails.length > 0
          ? `${expenseDetails.length} entri biaya tercatat (lihat sheet Rincian Biaya Operasional)`
          : 'Belum ada entri biaya operasional pada periode ini',
    },
    {
      kind: 'total',
      label: 'LABA BERSIH TERCATAT',
      amount: data.net_profit,
      pctOfRevenue: pct(data.net_profit),
      note: 'Sudah memperhitungkan HPP, penyusutan stok, dan OPEX tercatat',
    },
    { kind: 'section', label: 'B. Neraca Persediaan & Informasi Arus Kas' },
    {
      kind: 'item',
      label: 'Estimasi Nilai Persediaan Stok Aktif (Basis HPP)',
      amount: data.balance_sheet.total_inventory_valuation,
      pctOfRevenue: null,
      note: `${data.balance_sheet.total_active_items.toLocaleString('id-ID')} SKU aktif (${data.balance_sheet.low_stock_count} stok menipis/habis)`,
    },
    {
      kind: 'item',
      label: 'Setoran Konsinyasi Dibayar (Informasi Arus Kas)',
      amount: data.consignment_cost,
      pctOfRevenue: null,
      note: 'Pembayaran kewajiban supplier; tidak dikurangkan dua kali dari laba',
    },
    {
      kind: 'total',
      label: 'TOTAL ESTIMASI ASET PERSEDIAAN TOKO',
      amount: data.balance_sheet.total_store_wealth,
      pctOfRevenue: null,
    },
    {
      kind: 'note',
      label:
        'Catatan: Seluruh nominal disajikan dalam Rupiah (IDR) berdasarkan zona waktu WIB (Asia/Jakarta).',
    },
  ];

  renderAccountingStatementSheet(ws, cursor, statementLines, {
    kpiStartRow: finKpiStartRow,
    kpiCards: finKpiCards,
    bannerSubtitle: finSubtitle,
  });

  // ── Sheet 2: Rincian Pembayaran ───────────────────────────────────────────
  const wsPay = wb.addWorksheet('Rincian Pembayaran', {
    properties: { tabColor: { argb: EXCEL_COLORS.HEADER_BG } },
  });

  const payHeaderRow = renderSheetBanner(wsPay, {
    title: `Rincian Metode Pembayaran — ${meta.storeName}`,
    subtitle: `${branchLabel}Periode: ${data.startDate} s/d ${data.endDate} (WIB)`,
    colCount: PAYMENT_BREAKDOWN_COLUMNS.length,
  });

  const payFirstRow = payHeaderRow + 1;
  const totalPayAmount = data.payment_methods.reduce((a, m) => a + Math.round(Number(m.total_amount) || 0), 0);
  const totalPayCount = data.payment_methods.reduce((a, m) => a + Math.round(Number(m.count) || 0), 0);
  const payLastRow =
    data.payment_methods.length > 0 ? payFirstRow + data.payment_methods.length - 1 : payFirstRow - 1;

  if (data.payment_methods.length === 0) {
    wsPay.mergeCells(`A${payFirstRow}:E${payFirstRow}`);
    const c = wsPay.getCell(`A${payFirstRow}`);
    c.value = 'Belum ada transaksi pembayaran tercatat pada periode ini.';
    c.alignment = { vertical: 'middle', horizontal: 'center' };
    c.font = { name: EXCEL_FONT_NAME, size: 10.5, italic: true, color: { argb: EXCEL_COLORS.INK_SECONDARY } };
    wsPay.getRow(payFirstRow).height = 30;
  } else {
    data.payment_methods.forEach((m, idx) => {
      const r = payFirstRow + idx;
      const row = wsPay.getRow(r);
      const amt = Math.round(Number(m.total_amount) || 0);
      row.getCell(1).value = idx + 1;
      row.getCell(2).value = formatPaymentMethodLabel(m.payment_method);
      row.getCell(3).value = Math.round(Number(m.count) || 0);
      row.getCell(4).value = amt;
      row.getCell(5).value = totalPayAmount > 0 ? amt / totalPayAmount : 0;
    });
  }

  let payTotalRowIdx: number | undefined;
  if (data.payment_methods.length > 0) {
    payTotalRowIdx = payLastRow + 1;
    const totalRow = wsPay.getRow(payTotalRowIdx);
    totalRow.getCell(2).value = 'TOTAL PEMBAYARAN';
    totalRow.getCell(3).value = { formula: `SUM(C${payFirstRow}:C${payLastRow})`, result: totalPayCount };
    totalRow.getCell(4).value = { formula: `SUM(D${payFirstRow}:D${payLastRow})`, result: totalPayAmount };
    totalRow.getCell(5).value = totalPayAmount > 0 ? 1 : 0;
    styleTotalRow(totalRow, PAYMENT_BREAKDOWN_COLUMNS);
  }

  styleDataTable(wsPay, {
    headerRow: payHeaderRow,
    firstDataRow: payFirstRow,
    lastDataRow: payLastRow,
    totalRow: payTotalRowIdx,
    columns: PAYMENT_BREAKDOWN_COLUMNS,
    freeze: true,
    autoFilter: data.payment_methods.length > 0,
    showGridLines: false,
    landscape: false,
  });

  // ── Sheet 3: Rincian Kerugian Stok ────────────────────────────────────────
  const wsShrink = wb.addWorksheet('Rincian Kerugian Stok', {
    properties: { tabColor: { argb: EXCEL_COLORS.STATUS_DANGER_TEXT } },
  });

  const shrinkHeaderRow = renderSheetBanner(wsShrink, {
    title: `Rincian Kerugian Barang (Shrinkage) — ${meta.storeName}`,
    subtitle: `${branchLabel}Periode: ${data.startDate} s/d ${data.endDate} (WIB)  •  Total Kejadian: ${data.shrinkage_details.length}`,
    colCount: SHRINKAGE_COLUMNS.length,
  });

  const shrinkFirstRow = shrinkHeaderRow + 1;
  const shrinkLastRow =
    data.shrinkage_details.length > 0
      ? shrinkFirstRow + data.shrinkage_details.length - 1
      : shrinkFirstRow - 1;
  const shrinkCustomCells = new Set<string>();

  if (data.shrinkage_details.length === 0) {
    wsShrink.mergeCells(`A${shrinkFirstRow}:F${shrinkFirstRow}`);
    const c = wsShrink.getCell(`A${shrinkFirstRow}`);
    c.value = 'Tidak ada kerugian stok (rusak/kedaluwarsa/hilang) tercatat pada periode ini.';
    c.alignment = { vertical: 'middle', horizontal: 'center' };
    c.font = { name: EXCEL_FONT_NAME, size: 10.5, italic: true, color: { argb: EXCEL_COLORS.STATUS_SUCCESS_TEXT } };
    wsShrink.getRow(shrinkFirstRow).height = 30;
  } else {
    data.shrinkage_details.forEach((s, idx) => {
      const r = shrinkFirstRow + idx;
      const row = wsShrink.getRow(r);
      const lossVal = Math.abs(Math.round(Number(s.loss) || 0));
      row.getCell(1).value = idx + 1;
      row.getCell(2).value = s.created_at ? formatWibDateTime(s.created_at) : '-';
      row.getCell(3).value = sanitizeExcelText(s.product_name);
      row.getCell(4).value = formatShrinkageTypeLabel(s.type);
      row.getCell(5).value = Math.round(Number(s.qty) || 0);
      row.getCell(6).value = -lossVal;

      applyStatusPill(row.getCell(4), s.type === 'expired' ? 'warning' : 'danger');
      shrinkCustomCells.add(`${r}:4`);
    });
  }

  let shrinkTotalRowIdx: number | undefined;
  if (data.shrinkage_details.length > 0) {
    shrinkTotalRowIdx = shrinkLastRow + 1;
    const totalRow = wsShrink.getRow(shrinkTotalRowIdx);
    const totalQty = data.shrinkage_details.reduce((a, s) => a + Math.round(Number(s.qty) || 0), 0);
    const totalLoss = data.shrinkage_details.reduce((a, s) => a + Math.abs(Math.round(Number(s.loss) || 0)), 0);
    totalRow.getCell(3).value = 'TOTAL KERUGIAN STOK';
    totalRow.getCell(5).value = { formula: `SUBTOTAL(109,E${shrinkFirstRow}:E${shrinkLastRow})`, result: totalQty };
    totalRow.getCell(6).value = { formula: `SUBTOTAL(109,F${shrinkFirstRow}:F${shrinkLastRow})`, result: -totalLoss };
    styleTotalRow(totalRow, SHRINKAGE_COLUMNS);
  }

  styleDataTable(wsShrink, {
    headerRow: shrinkHeaderRow,
    firstDataRow: shrinkFirstRow,
    lastDataRow: shrinkLastRow,
    totalRow: shrinkTotalRowIdx,
    columns: SHRINKAGE_COLUMNS,
    freeze: true,
    autoFilter: data.shrinkage_details.length > 0,
    showGridLines: false,
    landscape: true,
    preserveCustomCellStyles: (r, c) => shrinkCustomCells.has(`${r}:${c}`),
  });

  // ── Sheet 4: Rincian Biaya Operasional (OPEX) ─────────────────────────────
  const wsOpex = wb.addWorksheet('Rincian Biaya Operasional', {
    properties: { tabColor: { argb: EXCEL_COLORS.STATUS_WARNING_TEXT } },
  });

  const opexHeaderRow = renderSheetBanner(wsOpex, {
    title: `Rincian Biaya Operasional (OPEX) — ${meta.storeName}`,
    subtitle: `${branchLabel}Periode: ${data.startDate} s/d ${data.endDate} (WIB)  •  Total Entri: ${expenseDetails.length}`,
    colCount: EXPENSE_COLUMNS.length,
  });

  const opexFirstRow = opexHeaderRow + 1;
  const opexLastRow =
    expenseDetails.length > 0 ? opexFirstRow + expenseDetails.length - 1 : opexFirstRow - 1;

  if (expenseDetails.length === 0) {
    wsOpex.mergeCells(`A${opexFirstRow}:F${opexFirstRow}`);
    const c = wsOpex.getCell(`A${opexFirstRow}`);
    c.value = 'Belum ada catatan pengeluaran operasional (OPEX) pada periode ini.';
    c.alignment = { vertical: 'middle', horizontal: 'center' };
    c.font = { name: EXCEL_FONT_NAME, size: 10.5, italic: true, color: { argb: EXCEL_COLORS.INK_SECONDARY } };
    wsOpex.getRow(opexFirstRow).height = 30;
  } else {
    expenseDetails.forEach((exp, idx) => {
      const r = opexFirstRow + idx;
      const row = wsOpex.getRow(r);
      const amt = Math.abs(Math.round(Number(exp.amount) || 0));
      row.getCell(1).value = idx + 1;
      row.getCell(2).value = sanitizeExcelText(String(exp.expense_date || '').slice(0, 10));
      row.getCell(3).value = sanitizeExcelText(formatOpexCategoryLabel(exp.category));
      row.getCell(4).value = sanitizeExcelText(exp.description);
      row.getCell(5).value = formatPaymentMethodLabel(exp.payment_source || 'cash');
      row.getCell(6).value = -amt;
    });
  }

  let opexTotalRowIdx: number | undefined;
  if (expenseDetails.length > 0) {
    opexTotalRowIdx = opexLastRow + 1;
    const totalRow = wsOpex.getRow(opexTotalRowIdx);
    const sumOpex = expenseDetails.reduce((a, e) => a + Math.abs(Math.round(Number(e.amount) || 0)), 0);
    totalRow.getCell(4).value = 'TOTAL BIAYA OPERASIONAL (OPEX)';
    totalRow.getCell(6).value = { formula: `SUBTOTAL(109,F${opexFirstRow}:F${opexLastRow})`, result: -sumOpex };
    styleTotalRow(totalRow, EXPENSE_COLUMNS);
  }

  styleDataTable(wsOpex, {
    headerRow: opexHeaderRow,
    firstDataRow: opexFirstRow,
    lastDataRow: opexLastRow,
    totalRow: opexTotalRowIdx,
    columns: EXPENSE_COLUMNS,
    freeze: true,
    autoFilter: expenseDetails.length > 0,
    showGridLines: false,
    landscape: true,
  });

  return wb;
}
