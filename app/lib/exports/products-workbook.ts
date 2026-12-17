import ExcelJS from 'exceljs';
import {
  EXCEL_COLORS,
  EXCEL_FONT_NAME,
  EXCEL_NUM_FMT,
  EXCEL_ROW_HEIGHT,
  applyStatusPill,
  createFahinexWorkbook,
  formatWibTimestamp,
  renderKpiStrip,
  renderSheetBanner,
  sanitizeExcelText,
  styleDataTable,
  styleTotalRow,
  type ColumnSpec,
} from '@/lib/exports/workbook-theme';
import {
  MAX_CSV_IMPORT_ROWS,
  type CsvParseError,
  type CsvParseResult,
  type CsvProductRow,
} from '@/lib/products/csv';

export interface ExportProductRecord {
  barcode: string;
  name: string;
  category: string;
  unit: string;
  cost_price: number | string;
  sell_price: number | string;
  stock_qty: number | string;
  reorder_threshold: number | string;
  nearest_expiry_date?: string | Date | null;
}

export interface ExportWorkbookMeta {
  storeName: string;
  outletName?: string;
  generatedAt?: Date;
}

const EXPIRING_SOON_DAYS = 7;
const TEMPLATE_ENTRY_ROWS = 500;
const TEMPLATE_UNIT_DROPDOWN = '"pcs,botol,bungkus,sachet,dus,pack,kg,gram,liter,box,kaleng"';

const CATALOG_COLUMNS: readonly ColumnSpec[] = [
  { header: 'No.', minWidth: 7, maxWidth: 10, align: 'center', numFmt: EXCEL_NUM_FMT.INT, secondary: true },
  { header: 'Barcode', minWidth: 18, maxWidth: 32, align: 'left', numFmt: EXCEL_NUM_FMT.TEXT },
  { header: 'Nama Produk', minWidth: 28, maxWidth: 56, align: 'left', wrapText: true },
  { header: 'Kategori', minWidth: 16, maxWidth: 30, align: 'left', wrapText: true },
  { header: 'Satuan', minWidth: 11, maxWidth: 16, align: 'center', secondary: true },
  { header: 'Harga Modal', minWidth: 16, maxWidth: 26, align: 'right', numFmt: EXCEL_NUM_FMT.IDR },
  { header: 'Harga Jual', minWidth: 16, maxWidth: 26, align: 'right', numFmt: EXCEL_NUM_FMT.IDR },
  { header: 'Margin / Unit', minWidth: 17, maxWidth: 26, align: 'right', numFmt: EXCEL_NUM_FMT.IDR },
  { header: 'Margin %', minWidth: 13, maxWidth: 16, align: 'right', numFmt: EXCEL_NUM_FMT.PCT },
  { header: 'Stok', minWidth: 10, maxWidth: 16, align: 'right', numFmt: EXCEL_NUM_FMT.INT },
  { header: 'Min. Stok', minWidth: 13, maxWidth: 16, align: 'right', numFmt: EXCEL_NUM_FMT.INT, secondary: true },
  { header: 'Nilai Aset Stok', minWidth: 19, maxWidth: 28, align: 'right', numFmt: EXCEL_NUM_FMT.IDR },
  { header: 'Status Stok', minWidth: 15, maxWidth: 18, align: 'center' },
  { header: 'Kedaluwarsa', minWidth: 15, maxWidth: 18, align: 'center', numFmt: EXCEL_NUM_FMT.TEXT, secondary: true },
];

const CATEGORY_SUMMARY_COLUMNS: readonly ColumnSpec[] = [
  { header: 'No.', minWidth: 7, maxWidth: 10, align: 'center', numFmt: EXCEL_NUM_FMT.INT, secondary: true },
  { header: 'Kategori', minWidth: 24, maxWidth: 42, align: 'left', wrapText: true },
  { header: 'Jumlah SKU', minWidth: 15, maxWidth: 19, align: 'right', numFmt: EXCEL_NUM_FMT.INT },
  { header: 'Total Unit Stok', minWidth: 18, maxWidth: 22, align: 'right', numFmt: EXCEL_NUM_FMT.INT },
  { header: 'Nilai Aset Modal', minWidth: 20, maxWidth: 28, align: 'right', numFmt: EXCEL_NUM_FMT.IDR },
  { header: 'Stok Menipis / Habis', minWidth: 22, maxWidth: 26, align: 'right', numFmt: EXCEL_NUM_FMT.INT },
  { header: 'Rata-rata Margin %', minWidth: 20, maxWidth: 24, align: 'right', numFmt: EXCEL_NUM_FMT.PCT },
];

function formatExpiryDateIso(val: string | Date | null | undefined): string {
  if (!val) return '-';
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? '-' : val.toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  return s ? s.slice(0, 10) : '-';
}

function getDaysUntilExpiry(isoDate: string, now: Date): number | null {
  if (!isoDate || isoDate === '-') return null;
  const target = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(target.getTime())) return null;
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.floor((target.getTime() - todayUtc) / 86_400_000);
}

/**
 * Builds an ergonomic 2-sheet Excel workbook (`Katalog Produk` + `Ringkasan Kategori`)
 * designed for scanning hundreds of SKUs with frozen headers, live SUBTOTAL KPI cards,
 * subtle zebra striping, 24pt row height, soft stock-status pills, and text-safe barcodes.
 *
 * @param meta - Store & outlet branding metadata.
 * @param products - Complete active product catalog rows.
 * @returns Styled ExcelJS Workbook ready for buffer serialization.
 */
export function buildProductsCatalogWorkbook(
  meta: ExportWorkbookMeta,
  products: readonly ExportProductRecord[]
): ExcelJS.Workbook {
  const now = meta.generatedAt ?? new Date();
  const wb = createFahinexWorkbook(`Katalog Produk — ${meta.storeName}`);

  // ── Sheet 1: Katalog Produk ───────────────────────────────────────────────
  const ws = wb.addWorksheet('Katalog Produk', {
    properties: { tabColor: { argb: EXCEL_COLORS.BANNER_BG } },
  });

  const branchLabel = meta.outletName && meta.outletName !== meta.storeName
    ? `Cabang: ${meta.outletName}  •  `
    : '';
  const catalogSubtitle = `${branchLabel}Diekspor: ${formatWibTimestamp(now)}  •  Total SKU Aktif: ${products.length.toLocaleString('id-ID')}`;
  let cursor = renderSheetBanner(ws, {
    title: `Katalog Produk & Stok — ${meta.storeName}`,
    subtitle: catalogSubtitle,
    colCount: CATALOG_COLUMNS.length,
  });

  const kpiStartRow = cursor;
  const headerRow = cursor + 3; // KPI strip occupies cursor..cursor+2
  const firstDataRow = headerRow + 1;
  const lastDataRow = products.length > 0 ? firstDataRow + products.length - 1 : firstDataRow;

  let totalUnits = 0;
  let totalAssetValue = 0;
  let lowStockCount = 0;

  for (const p of products) {
    const cost = Math.round(Number(p.cost_price) || 0);
    const stock = Math.round(Number(p.stock_qty) || 0);
    const reorder = Math.round(Number(p.reorder_threshold) || 0);
    totalUnits += stock;
    totalAssetValue += cost * stock;
    if (stock <= reorder) lowStockCount++;
  }

  const catalogKpis = [
    {
      label: 'SKU DITAMPILKAN (TERFILTER)',
      value:
        products.length > 0
          ? { formula: `SUBTOTAL(103,C${firstDataRow}:C${lastDataRow})`, result: products.length }
          : 0,
      numFmt: EXCEL_NUM_FMT.INT,
      startCol: 1,
      endCol: 3,
    },
    {
      label: 'TOTAL UNIT STOK',
      value:
        products.length > 0
          ? { formula: `SUBTOTAL(109,J${firstDataRow}:J${lastDataRow})`, result: totalUnits }
          : 0,
      numFmt: EXCEL_NUM_FMT.INT,
      startCol: 4,
      endCol: 6,
    },
    {
      label: 'NILAI MODAL PERSEDIAAN',
      value:
        products.length > 0
          ? { formula: `SUBTOTAL(109,L${firstDataRow}:L${lastDataRow})`, result: totalAssetValue }
          : 0,
      numFmt: EXCEL_NUM_FMT.IDR,
      startCol: 7,
      endCol: 10,
    },
    {
      label: 'PERLU RESTOK (HABIS / MENIPIS)',
      value: lowStockCount,
      numFmt: EXCEL_NUM_FMT.INT,
      tone: (lowStockCount > 0 ? 'warning' : 'success') as 'warning' | 'success',
      startCol: 11,
      endCol: 14,
    },
  ];
  cursor = renderKpiStrip(ws, kpiStartRow, catalogKpis);

  const customStyledCells = new Set<string>();

  if (products.length === 0) {
    const emptyRow = ws.getRow(firstDataRow);
    ws.mergeCells(`A${firstDataRow}:N${firstDataRow}`);
    emptyRow.getCell(1).value = 'Belum ada produk aktif pada cabang ini.';
    emptyRow.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };
    emptyRow.getCell(1).font = {
      name: EXCEL_FONT_NAME,
      size: 10.5,
      italic: true,
      color: { argb: EXCEL_COLORS.INK_SECONDARY },
    };
    emptyRow.height = 32;
  } else {
    products.forEach((p, idx) => {
      const r = firstDataRow + idx;
      const row = ws.getRow(r);
      const cost = Math.round(Number(p.cost_price) || 0);
      const sell = Math.round(Number(p.sell_price) || 0);
      const stock = Math.round(Number(p.stock_qty) || 0);
      const reorder = Math.round(Number(p.reorder_threshold) || 0);
      const margin = sell - cost;
      const marginPct = sell > 0 ? margin / sell : 0;
      const assetValue = cost * stock;
      const expiryIso = formatExpiryDateIso(p.nearest_expiry_date);
      const daysUntilExp = getDaysUntilExpiry(expiryIso, now);

      const statusLabel = stock <= 0 ? 'Habis' : stock <= reorder ? 'Menipis' : 'Aman';
      const statusTone = stock <= 0 ? 'danger' : stock <= reorder ? 'warning' : 'success';

      row.getCell(1).value = idx + 1;
      row.getCell(2).value = sanitizeExcelText(p.barcode);
      row.getCell(3).value = sanitizeExcelText(p.name);
      row.getCell(4).value = sanitizeExcelText(p.category || 'Lainnya');
      row.getCell(5).value = sanitizeExcelText(p.unit || 'pcs');
      row.getCell(6).value = cost;
      row.getCell(7).value = sell;
      row.getCell(8).value = { formula: `G${r}-F${r}`, result: margin };
      row.getCell(9).value = { formula: `IF(G${r}>0,(G${r}-F${r})/G${r},0)`, result: marginPct };
      row.getCell(10).value = stock;
      row.getCell(11).value = reorder;
      row.getCell(12).value = { formula: `F${r}*J${r}`, result: assetValue };
      row.getCell(13).value = statusLabel;
      row.getCell(14).value = expiryIso;

      applyStatusPill(row.getCell(13), statusTone);
      customStyledCells.add(`${r}:13`);

      if (daysUntilExp !== null && daysUntilExp <= EXPIRING_SOON_DAYS) {
        applyStatusPill(row.getCell(14), daysUntilExp < 0 ? 'danger' : 'warning');
        customStyledCells.add(`${r}:14`);
      }
    });
  }

  let catalogTotalRowIdx: number | undefined;
  if (products.length > 0) {
    catalogTotalRowIdx = lastDataRow + 1;
    const totalRow = ws.getRow(catalogTotalRowIdx);
    totalRow.getCell(3).value = `TOTAL (${products.length.toLocaleString('id-ID')} SKU)`;
    totalRow.getCell(10).value = {
      formula: `SUBTOTAL(109,J${firstDataRow}:J${lastDataRow})`,
      result: totalUnits,
    };
    totalRow.getCell(12).value = {
      formula: `SUBTOTAL(109,L${firstDataRow}:L${lastDataRow})`,
      result: totalAssetValue,
    };
    styleTotalRow(totalRow, CATALOG_COLUMNS);
  }

  styleDataTable(ws, {
    headerRow: cursor,
    firstDataRow,
    lastDataRow: products.length > 0 ? lastDataRow : firstDataRow - 1,
    totalRow: catalogTotalRowIdx,
    kpiStartRow,
    kpiCards: catalogKpis,
    bannerSubtitle: catalogSubtitle,
    columns: CATALOG_COLUMNS,
    freeze: true,
    autoFilter: products.length > 0,
    showGridLines: false,
    landscape: true,
    preserveCustomCellStyles: (r, c) => customStyledCells.has(`${r}:${c}`),
  });

  // ── Sheet 2: Ringkasan Kategori ───────────────────────────────────────────
  const catMap = new Map<
    string,
    { skuCount: number; units: number; valuation: number; lowStock: number; marginPctSum: number; pricedCount: number }
  >();

  for (const p of products) {
    const cat = (p.category || 'Lainnya').trim() || 'Lainnya';
    const cost = Math.round(Number(p.cost_price) || 0);
    const sell = Math.round(Number(p.sell_price) || 0);
    const stock = Math.round(Number(p.stock_qty) || 0);
    const reorder = Math.round(Number(p.reorder_threshold) || 0);

    const entry = catMap.get(cat) ?? {
      skuCount: 0,
      units: 0,
      valuation: 0,
      lowStock: 0,
      marginPctSum: 0,
      pricedCount: 0,
    };
    entry.skuCount += 1;
    entry.units += stock;
    entry.valuation += cost * stock;
    if (stock <= reorder) entry.lowStock += 1;
    if (sell > 0) {
      entry.marginPctSum += (sell - cost) / sell;
      entry.pricedCount += 1;
    }
    catMap.set(cat, entry);
  }

  const catEntries = Array.from(catMap.entries()).sort((a, b) => b[1].valuation - a[1].valuation);
  const wsCat = wb.addWorksheet('Ringkasan Kategori', {
    properties: { tabColor: { argb: EXCEL_COLORS.HEADER_BG } },
  });

  const catHeaderRow = renderSheetBanner(wsCat, {
    title: `Ringkasan Persediaan per Kategori — ${meta.storeName}`,
    subtitle: `${branchLabel}Diekspor: ${formatWibTimestamp(now)}  •  Total Kategori: ${catEntries.length}`,
    colCount: CATEGORY_SUMMARY_COLUMNS.length,
  });

  const catFirstRow = catHeaderRow + 1;
  const catLastRow = catEntries.length > 0 ? catFirstRow + catEntries.length - 1 : catFirstRow - 1;
  const catCustomCells = new Set<string>();

  catEntries.forEach(([catName, agg], idx) => {
    const r = catFirstRow + idx;
    const row = wsCat.getRow(r);
    row.getCell(1).value = idx + 1;
    row.getCell(2).value = sanitizeExcelText(catName);
    row.getCell(3).value = agg.skuCount;
    row.getCell(4).value = agg.units;
    row.getCell(5).value = agg.valuation;
    row.getCell(6).value = agg.lowStock;
    row.getCell(7).value = agg.pricedCount > 0 ? agg.marginPctSum / agg.pricedCount : 0;

    if (agg.lowStock > 0) {
      applyStatusPill(row.getCell(6), 'warning');
      row.getCell(6).alignment = { vertical: 'middle', horizontal: 'right' };
      catCustomCells.add(`${r}:6`);
    }
  });

  let catTotalRowIdx: number | undefined;
  if (catEntries.length > 0) {
    catTotalRowIdx = catLastRow + 1;
    const totalRow = wsCat.getRow(catTotalRowIdx);
    totalRow.getCell(2).value = 'TOTAL KESELURUHAN';
    totalRow.getCell(3).value = {
      formula: `SUM(C${catFirstRow}:C${catLastRow})`,
      result: products.length,
    };
    totalRow.getCell(4).value = {
      formula: `SUM(D${catFirstRow}:D${catLastRow})`,
      result: totalUnits,
    };
    totalRow.getCell(5).value = {
      formula: `SUM(E${catFirstRow}:E${catLastRow})`,
      result: totalAssetValue,
    };
    totalRow.getCell(6).value = {
      formula: `SUM(F${catFirstRow}:F${catLastRow})`,
      result: lowStockCount,
    };
    styleTotalRow(totalRow, CATEGORY_SUMMARY_COLUMNS);
  }

  styleDataTable(wsCat, {
    headerRow: catHeaderRow,
    firstDataRow: catFirstRow,
    lastDataRow: catLastRow,
    totalRow: catTotalRowIdx,
    columns: CATEGORY_SUMMARY_COLUMNS,
    freeze: true,
    autoFilter: catEntries.length > 0,
    showGridLines: false,
    landscape: false,
    preserveCustomCellStyles: (r, c) => catCustomCells.has(`${r}:${c}`),
  });

  return wb;
}

const TEMPLATE_COLUMNS: readonly ColumnSpec[] = [
  { header: 'Barcode *', minWidth: 20, maxWidth: 28, align: 'left', numFmt: EXCEL_NUM_FMT.TEXT },
  { header: 'Nama Produk *', minWidth: 32, maxWidth: 46, align: 'left', wrapText: true },
  { header: 'Kategori', minWidth: 18, maxWidth: 26, align: 'left' },
  { header: 'Satuan', minWidth: 14, maxWidth: 18, align: 'center' },
  { header: 'Harga Modal', minWidth: 17, maxWidth: 22, align: 'right', numFmt: EXCEL_NUM_FMT.INT },
  { header: 'Harga Jual *', minWidth: 17, maxWidth: 22, align: 'right', numFmt: EXCEL_NUM_FMT.INT },
  { header: 'Stok Awal', minWidth: 14, maxWidth: 18, align: 'right', numFmt: EXCEL_NUM_FMT.INT },
  { header: 'Batas Min. Stok', minWidth: 18, maxWidth: 22, align: 'right', numFmt: EXCEL_NUM_FMT.INT },
];

const GUIDE_COLUMNS: readonly ColumnSpec[] = [
  { header: 'Nama Kolom', minWidth: 20, maxWidth: 26, align: 'left' },
  { header: 'Status', minWidth: 14, maxWidth: 16, align: 'center' },
  { header: 'Format Data', minWidth: 20, maxWidth: 24, align: 'left' },
  { header: 'Contoh', minWidth: 24, maxWidth: 30, align: 'left' },
  { header: 'Catatan Pengisian', minWidth: 42, maxWidth: 64, align: 'left', wrapText: true },
];

/**
 * Builds a user-friendly Excel import template (`Data Produk` + `Panduan Pengisian`)
 * with 500 pre-formatted rows, text-locked Barcode column (`@`), unit dropdowns,
 * numeric validations, and 2 example rows.
 */
export function buildProductsTemplateWorkbook(storeName = 'Fahinex POS'): ExcelJS.Workbook {
  const wb = createFahinexWorkbook(`Template Impor Produk — ${storeName}`);

  // ── Sheet 1: Data Produk ──────────────────────────────────────────────────
  const ws = wb.addWorksheet('Data Produk', {
    properties: { tabColor: { argb: EXCEL_COLORS.BANNER_BG } },
  });

  const headerRow = renderSheetBanner(ws, {
    title: `Template Impor Produk — ${storeName}`,
    subtitle:
      'Kolom bertanda (*) wajib diisi. Kolom Barcode diformat Teks (@) agar angka 13 digit tidak rusak. Maksimal 500 produk per unggahan.',
    colCount: TEMPLATE_COLUMNS.length,
  });

  const sampleRows: Array<Array<string | number>> = [
    ['899000100001', 'Kopi Hitam Sachet', 'Minuman', 'pcs', 1200, 2000, 50, 10],
    ['899000100002', 'Air Mineral 600ml', 'Minuman', 'botol', 2200, 3500, 48, 12],
  ];

  const firstEntryRow = headerRow + 1;
  sampleRows.forEach((vals, idx) => {
    const r = firstEntryRow + idx;
    const row = ws.getRow(r);
    vals.forEach((v, cIdx) => {
      row.getCell(cIdx + 1).value = v;
    });
  });

  styleDataTable(ws, {
    headerRow,
    firstDataRow: firstEntryRow,
    lastDataRow: firstEntryRow + sampleRows.length - 1,
    columns: TEMPLATE_COLUMNS,
    freeze: true,
    autoFilter: false,
    showGridLines: true,
    landscape: true,
  });

  // Pre-format 500 entry rows with explicit text format on Barcode + Excel Data Validations
  const lastEntryRow = firstEntryRow + TEMPLATE_ENTRY_ROWS - 1;
  ws.getColumn(1).numFmt = EXCEL_NUM_FMT.TEXT;
  ws.getColumn(5).numFmt = EXCEL_NUM_FMT.INT;
  ws.getColumn(6).numFmt = EXCEL_NUM_FMT.INT;
  ws.getColumn(7).numFmt = EXCEL_NUM_FMT.INT;
  ws.getColumn(8).numFmt = EXCEL_NUM_FMT.INT;

  for (let r = firstEntryRow + sampleRows.length; r <= lastEntryRow; r++) {
    const row = ws.getRow(r);
    row.height = EXCEL_ROW_HEIGHT.DATA;
    row.getCell(1).numFmt = EXCEL_NUM_FMT.TEXT;
  }

  for (let r = firstEntryRow; r <= lastEntryRow; r++) {
    ws.getCell(`D${r}`).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [TEMPLATE_UNIT_DROPDOWN],
      showErrorMessage: true,
      errorStyle: 'information',
      errorTitle: 'Satuan Kustom',
      error: 'Anda tetap dapat mengetik satuan lain sesuai kebutuhan toko.',
    };
    ws.getCell(`E${r}`).dataValidation = {
      type: 'whole',
      operator: 'greaterThanOrEqual',
      allowBlank: true,
      formulae: [0],
      showErrorMessage: true,
      errorStyle: 'stop',
      errorTitle: 'Harga Modal Tidak Valid',
      error: 'Masukkan angka bulat >= 0 tanpa simbol Rp.',
    };
    ws.getCell(`F${r}`).dataValidation = {
      type: 'whole',
      operator: 'greaterThan',
      allowBlank: false,
      formulae: [0],
      showErrorMessage: true,
      errorStyle: 'stop',
      errorTitle: 'Harga Jual Wajib > 0',
      error: 'Masukkan angka bulat lebih dari 0 tanpa simbol Rp.',
    };
    ws.getCell(`G${r}`).dataValidation = {
      type: 'whole',
      operator: 'greaterThanOrEqual',
      allowBlank: true,
      formulae: [0],
    };
    ws.getCell(`H${r}`).dataValidation = {
      type: 'whole',
      operator: 'greaterThanOrEqual',
      allowBlank: true,
      formulae: [0],
    };
  }

  // ── Sheet 2: Panduan Pengisian ────────────────────────────────────────────
  const wsGuide = wb.addWorksheet('Panduan Pengisian', {
    properties: { tabColor: { argb: EXCEL_COLORS.HEADER_BG } },
  });

  const guideHeaderRow = renderSheetBanner(wsGuide, {
    title: 'Panduan Pengisian Template Impor Produk',
    subtitle: 'Simpan file dalam format .xlsx lalu unggah langsung di Admin → Produk → Impor Produk.',
    colCount: GUIDE_COLUMNS.length,
  });

  const guideRows: Array<[string, string, string, string, string]> = [
    ['Barcode *', 'Wajib', 'Teks (@)', '899000100001', 'Kode unik produk (maks. 64 karakter). Jika barcode sudah terdaftar, data produk akan diperbarui otomatis.'],
    ['Nama Produk *', 'Wajib', 'Teks', 'Kopi Hitam Sachet', 'Nama produk yang tampil di kasir dan struk (maks. 150 karakter).'],
    ['Kategori', 'Opsional', 'Teks', 'Minuman', 'Kelompok produk untuk laporan & filter. Kosong = otomatis diisi "Lainnya".'],
    ['Satuan', 'Opsional', 'Daftar / Teks', 'pcs, botol, dus', 'Satuan penjualan. Kosong = otomatis diisi "pcs".'],
    ['Harga Modal', 'Opsional', 'Angka (>= 0)', '1200', 'Harga beli/HPP per satuan (tanpa Rp/titik). Digunakan untuk menghitung laba bersih.'],
    ['Harga Jual *', 'Wajib', 'Angka (> 0)', '2000', 'Harga jual ke pelanggan per satuan (tanpa Rp/titik). Harus lebih besar dari 0.'],
    ['Stok Awal', 'Opsional', 'Angka (>= 0)', '50', 'Jumlah stok saat ini. Selisih stok akan tercatat otomatis di riwayat mutasi.'],
    ['Batas Min. Stok', 'Opsional', 'Angka (>= 0)', '10', 'Ambang batas peringatan stok menipis. Kosong = otomatis diisi 5.'],
  ];

  const guideFirstRow = guideHeaderRow + 1;
  const guideCustomCells = new Set<string>();
  guideRows.forEach((vals, idx) => {
    const r = guideFirstRow + idx;
    const row = wsGuide.getRow(r);
    vals.forEach((v, cIdx) => {
      row.getCell(cIdx + 1).value = v;
    });
    applyStatusPill(row.getCell(2), vals[1] === 'Wajib' ? 'danger' : 'neutral');
    guideCustomCells.add(`${r}:2`);
  });

  styleDataTable(wsGuide, {
    headerRow: guideHeaderRow,
    firstDataRow: guideFirstRow,
    lastDataRow: guideFirstRow + guideRows.length - 1,
    columns: GUIDE_COLUMNS,
    freeze: true,
    autoFilter: false,
    showGridLines: false,
    landscape: true,
    preserveCustomCellStyles: (r, c) => guideCustomCells.has(`${r}:${c}`),
  });

  return wb;
}

function extractExcelCellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') {
    return Number.isInteger(value) ? String(value) : String(value);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map(part => part.text).join('').trim();
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text.trim();
    }
    if ('result' in value && value.result !== undefined && value.result !== null) {
      return extractExcelCellText(value.result as ExcelJS.CellValue);
    }
  }
  return String(value).trim();
}

function normalizeHeaderKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\*/g, '')
    .replace(/[^a-z0-9_]+/g, '')
    .trim();
}

function findHeaderColumnIndices(row: ExcelJS.Row) {
  const normalized: string[] = [];
  row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    normalized[colNumber] = normalizeHeaderKey(extractExcelCellText(cell.value));
  });

  const findCol = (aliases: string[]): number => {
    for (let c = 1; c < normalized.length; c++) {
      if (normalized[c] && aliases.includes(normalized[c])) return c;
    }
    return -1;
  };

  return {
    barcode: findCol(['barcode', 'kode', 'sku', 'kodeproduk']),
    name: findCol(['name', 'nama', 'namaproduk', 'nama_produk', 'namabarang']),
    category: findCol(['category', 'kategori']),
    unit: findCol(['unit', 'satuan']),
    cost_price: findCol(['costprice', 'cost_price', 'modal', 'hargamodal', 'harga_modal']),
    sell_price: findCol(['sellprice', 'sell_price', 'harga', 'hargajual', 'harga_jual']),
    stock_qty: findCol(['stockqty', 'stock_qty', 'stok', 'stock', 'stokawal']),
    reorder_threshold: findCol(['reorderthreshold', 'reorder_threshold', 'minstok', 'min_stok', 'batasstok', 'batasminstok']),
  };
}

/**
 * Parses an uploaded `.xlsx` spreadsheet buffer into validated `CsvProductRow[]`
 * compatible with `POST /api/products/import-csv`. Automatically locates the header row
 * within the first 10 rows and supports both Indonesian and English column names.
 *
 * @param buffer - Raw `.xlsx` file bytes.
 * @returns Validated product rows and per-row errors.
 */
export async function parseProductsXlsxBuffer(
  buffer: Buffer | ArrayBuffer
): Promise<CsvParseResult> {
  const wb = new ExcelJS.Workbook();
  const nodeBuf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  await wb.xlsx.load(nodeBuf as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);

  const ws = wb.getWorksheet('Data Produk') ?? wb.worksheets[0];
  if (!ws) {
    return {
      rows: [],
      errors: [{ line: 1, reason: 'File Excel tidak memiliki lembar kerja (worksheet).' }],
    };
  }

  let headerRowNum = -1;
  let idx = {
    barcode: -1,
    name: -1,
    category: -1,
    unit: -1,
    cost_price: -1,
    sell_price: -1,
    stock_qty: -1,
    reorder_threshold: -1,
  };

  const scanLimit = Math.min(ws.rowCount, 10);
  for (let r = 1; r <= scanLimit; r++) {
    const candidate = findHeaderColumnIndices(ws.getRow(r));
    if (candidate.barcode > 0 && candidate.name > 0 && candidate.sell_price > 0) {
      headerRowNum = r;
      idx = candidate;
      break;
    }
  }

  if (headerRowNum === -1) {
    return {
      rows: [],
      errors: [
        {
          line: 1,
          reason:
            'Header wajib memuat kolom Barcode, Nama Produk (name), dan Harga Jual (sell_price). Gunakan Template Excel Fahinex.',
        },
      ],
    };
  }

  const rows: CsvProductRow[] = [];
  const errors: CsvParseError[] = [];
  let nonEmptyCount = 0;

  for (let r = headerRowNum + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const barcodeRaw = extractExcelCellText(row.getCell(idx.barcode).value).replace(/^'/, '');
    const nameRaw = extractExcelCellText(row.getCell(idx.name).value).replace(/^'/, '');
    const sellRaw = extractExcelCellText(row.getCell(idx.sell_price).value);

    // Skip completely empty template rows
    if (!barcodeRaw && !nameRaw && !sellRaw) {
      continue;
    }

    nonEmptyCount++;
    if (nonEmptyCount > MAX_CSV_IMPORT_ROWS) {
      errors.push({
        line: r,
        reason: `Maksimal ${MAX_CSV_IMPORT_ROWS} produk per impor (baris selanjutnya dilewati).`,
      });
      break;
    }

    const barcode = barcodeRaw.trim().slice(0, 64);
    const name = nameRaw.trim().slice(0, 150);
    const category =
      (idx.category > 0 ? extractExcelCellText(row.getCell(idx.category).value).replace(/^'/, '') : '')
        .trim()
        .slice(0, 60) || 'Lainnya';
    const unit =
      (idx.unit > 0 ? extractExcelCellText(row.getCell(idx.unit).value).replace(/^'/, '') : '')
        .trim()
        .slice(0, 30) || 'pcs';

    const parseNumeric = (colIndex: number, fallback: number): number => {
      if (colIndex <= 0) return fallback;
      const cellVal = row.getCell(colIndex).value;
      if (typeof cellVal === 'number') return cellVal;
      const str = extractExcelCellText(cellVal);
      if (!str) return fallback;
      return Number(str.replace(/[^0-9.-]/g, ''));
    };

    const sellPrice = parseNumeric(idx.sell_price, Number.NaN);
    const costPrice = parseNumeric(idx.cost_price, 0);
    const stockQty = parseNumeric(idx.stock_qty, 0);
    const reorderThreshold = parseNumeric(idx.reorder_threshold, 5);

    if (!barcode) {
      errors.push({ line: r, reason: 'Barcode kosong.' });
      continue;
    }
    if (!name) {
      errors.push({ line: r, reason: 'Nama produk kosong.' });
      continue;
    }
    if (!Number.isFinite(sellPrice) || sellPrice <= 0) {
      errors.push({ line: r, reason: 'Harga jual harus angka > 0.' });
      continue;
    }
    if (!Number.isFinite(costPrice) || costPrice < 0) {
      errors.push({ line: r, reason: 'Harga modal harus angka >= 0.' });
      continue;
    }
    if (!Number.isFinite(stockQty) || stockQty < 0) {
      errors.push({ line: r, reason: 'Stok harus angka >= 0.' });
      continue;
    }

    rows.push({
      barcode,
      name,
      category,
      unit,
      cost_price: Math.round(costPrice),
      sell_price: Math.round(sellPrice),
      stock_qty: Math.round(stockQty),
      reorder_threshold:
        Number.isFinite(reorderThreshold) && reorderThreshold >= 0
          ? Math.round(reorderThreshold)
          : 5,
    });
  }

  if (rows.length === 0 && errors.length === 0) {
    errors.push({ line: headerRowNum + 1, reason: 'Tidak ditemukan baris produk yang terisi.' });
  }

  return { rows, errors };
}
