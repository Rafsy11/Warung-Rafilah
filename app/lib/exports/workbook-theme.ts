import ExcelJS from 'exceljs';
import { NextResponse } from 'next/server';

export const EXCEL_FONT_NAME = 'Calibri';

export const EXCEL_ROW_HEIGHT = {
  TITLE: 30,
  SUBTITLE: 20,
  SPACER: 10,
  KPI_LABEL: 18,
  KPI_VALUE: 26,
  SECTION: 25,
  HEADER: 30,
  DATA: 24,
  DATA_WRAPPED: 36,
  TOTAL: 28,
} as const;

/**
 * Ergonomic low-glare palette tuned for long reading sessions across hundreds of rows.
 * Uses deep Fahinex petroleum headers, charcoal ink (#1E293B instead of harsh #000000),
 * subtle cool-mist zebra rows (#F5F8F9), and soft pastel status fills.
 */
export const EXCEL_COLORS = {
  BANNER_BG: 'FF0F2E32',
  BANNER_TEXT: 'FFF8FAFC',
  BANNER_MUTED: 'FFB8D4D6',
  BANNER_ACCENT: 'FF14B8A6',
  HEADER_BG: 'FF18464B',
  HEADER_TEXT: 'FFFFFFFF',
  SECTION_BG: 'FFE8F1F2',
  SECTION_TEXT: 'FF0F2E32',
  KPI_BG: 'FFF2F7F7',
  KPI_BORDER: 'FFC5D8DA',
  ZEBRA_ODD: 'FFFFFFFF',
  ZEBRA_EVEN: 'FFF5F8F9',
  TOTAL_BG: 'FFEAF2F3',
  TOTAL_TEXT: 'FF0F2E32',
  INK_PRIMARY: 'FF1E293B',
  INK_SECONDARY: 'FF64748B',
  BORDER_ROW: 'FFE5ECF0',
  BORDER_STRONG: 'FF0F2E32',
  STATUS_DANGER_BG: 'FFFEE2E2',
  STATUS_DANGER_TEXT: 'FF991B1B',
  STATUS_WARNING_BG: 'FFFEF3C7',
  STATUS_WARNING_TEXT: 'FF92400E',
  STATUS_SUCCESS_BG: 'FFDCFCE7',
  STATUS_SUCCESS_TEXT: 'FF166534',
  STATUS_NEUTRAL_BG: 'FFF1F5F9',
  STATUS_NEUTRAL_TEXT: 'FF475569',
} as const;

export const EXCEL_NUM_FMT = {
  TEXT: '@',
  INT: '#,##0',
  IDR: '"Rp "#,##0;-"Rp "#,##0;"Rp "0',
  IDR_ACCOUNTING: '"Rp "#,##0;[Red]-"Rp "#,##0;"-"',
  PCT: '0.0%',
} as const;

export const EXCEL_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export type StatusTone = 'danger' | 'warning' | 'success' | 'neutral';

export interface ColumnSpec {
  header: string;
  minWidth: number;
  maxWidth: number;
  align: 'left' | 'center' | 'right';
  numFmt?: string;
  wrapText?: boolean;
  secondary?: boolean;
}

export interface KpiCardSpec {
  label: string;
  value: string | number | ExcelJS.CellFormulaValue;
  numFmt?: string;
  tone?: StatusTone;
  startCol: number;
  endCol: number;
}

/**
 * Neutralizes spreadsheet formula injection (`=`, `+`, `-`, `@`, tab, CR) on user-supplied text cells.
 *
 * @param value - Raw user text value.
 * @returns Formula-safe plain string for Excel cell display.
 * @example
 * sanitizeExcelText('=SUM(A1:A5)'); // "'=SUM(A1:A5)"
 */
export function sanitizeExcelText(value: unknown): string {
  if (value === null || value === undefined) return '';
  const raw = String(value).replace(/\r\n/g, '\n').trim();
  if (!raw) return '';
  if (/^[=+\-@\t\r]/.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

/**
 * Converts a 1-based column index into an Excel column letter (e.g., 1 -> A, 14 -> N).
 */
export function columnLetter(colIndex1Based: number): string {
  let n = colIndex1Based;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters || 'A';
}

/**
 * Formats a Date into human-readable Indonesian WIB timestamp (e.g., "17 Des 2026, 17:55 WIB").
 */
export function formatWibTimestamp(date = new Date()): string {
  const formatted = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
  return `${formatted.replace('.', ':')} WIB`;
}

/**
 * Formats an ISO date/timestamp into WIB HH:mm.
 */
export function formatWibTime(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(d)
    .replace('.', ':');
}

/**
 * Formats an ISO date/timestamp into WIB DD MMM YYYY, HH:mm.
 */
export function formatWibDateTime(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(d)
    .replace('.', ':');
}

/**
 * Creates a standardized Fahinex ExcelJS workbook configured to recalculate formulas on load.
 */
export function createFahinexWorkbook(title: string): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Fahinex POS';
  workbook.lastModifiedBy = 'Fahinex POS';
  workbook.created = new Date();
  workbook.modified = new Date();
  workbook.title = title;
  workbook.calcProperties = { fullCalcOnLoad: true };
  return workbook;
}

/**
 * Renders the branded Fahinex petroleum document banner in rows 1-2 with a clean spacer in row 3.
 *
 * @returns Next available row index (always 4).
 */
export function renderSheetBanner(
  ws: ExcelJS.Worksheet,
  opts: { title: string; subtitle: string; colCount: number }
): number {
  const lastCol = columnLetter(Math.max(1, opts.colCount));

  ws.mergeCells(`A1:${lastCol}1`);
  const titleCell = ws.getCell('A1');
  titleCell.value = sanitizeExcelText(opts.title);
  titleCell.font = {
    name: EXCEL_FONT_NAME,
    size: 14,
    bold: true,
    color: { argb: EXCEL_COLORS.BANNER_TEXT },
  };
  titleCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: EXCEL_COLORS.BANNER_BG },
  };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = EXCEL_ROW_HEIGHT.TITLE;

  ws.mergeCells(`A2:${lastCol}2`);
  const subtitleCell = ws.getCell('A2');
  subtitleCell.value = sanitizeExcelText(opts.subtitle);
  subtitleCell.font = {
    name: EXCEL_FONT_NAME,
    size: 9.5,
    color: { argb: EXCEL_COLORS.BANNER_MUTED },
  };
  subtitleCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: EXCEL_COLORS.BANNER_BG },
  };
  subtitleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(2).height = EXCEL_ROW_HEIGHT.SUBTITLE;

  for (let c = 1; c <= opts.colCount; c++) {
    ws.getRow(2).getCell(c).border = {
      bottom: { style: 'medium', color: { argb: EXCEL_COLORS.BANNER_ACCENT } },
    };
  }

  ws.getRow(3).height = EXCEL_ROW_HEIGHT.SPACER;
  return 4;
}

/**
 * Renders an ergonomic 2-row KPI summary strip (labels + live values/SUBTOTAL formulas)
 * inside the frozen zone above a data table.
 *
 * @returns Next available row index after a clean spacer row.
 */
export function renderKpiStrip(
  ws: ExcelJS.Worksheet,
  startRow: number,
  cards: KpiCardSpec[]
): number {
  const labelRow = ws.getRow(startRow);
  const valueRow = ws.getRow(startRow + 1);
  labelRow.height = EXCEL_ROW_HEIGHT.KPI_LABEL;
  valueRow.height = EXCEL_ROW_HEIGHT.KPI_VALUE;

  for (const card of cards) {
    const startLetter = columnLetter(card.startCol);
    const endLetter = columnLetter(card.endCol);
    if (card.endCol > card.startCol) {
      ws.mergeCells(`${startLetter}${startRow}:${endLetter}${startRow}`);
      ws.mergeCells(`${startLetter}${startRow + 1}:${endLetter}${startRow + 1}`);
    }

    const labelCell = ws.getCell(`${startLetter}${startRow}`);
    const valueCell = ws.getCell(`${startLetter}${startRow + 1}`);

    const bgColor =
      card.tone === 'danger'
        ? EXCEL_COLORS.STATUS_DANGER_BG
        : card.tone === 'warning'
          ? EXCEL_COLORS.STATUS_WARNING_BG
          : card.tone === 'success'
            ? EXCEL_COLORS.STATUS_SUCCESS_BG
            : EXCEL_COLORS.KPI_BG;

    const valueInk =
      card.tone === 'danger'
        ? EXCEL_COLORS.STATUS_DANGER_TEXT
        : card.tone === 'warning'
          ? EXCEL_COLORS.STATUS_WARNING_TEXT
          : card.tone === 'success'
            ? EXCEL_COLORS.STATUS_SUCCESS_TEXT
            : EXCEL_COLORS.TOTAL_TEXT;

    labelCell.value = card.label;
    labelCell.font = {
      name: EXCEL_FONT_NAME,
      size: 8.5,
      bold: true,
      color: { argb: EXCEL_COLORS.INK_SECONDARY },
    };
    labelCell.alignment = { vertical: 'bottom', horizontal: 'left', indent: 1 };

    valueCell.value = card.value;
    valueCell.font = {
      name: EXCEL_FONT_NAME,
      size: 12,
      bold: true,
      color: { argb: valueInk },
    };
    if (card.numFmt) {
      valueCell.numFmt = card.numFmt;
    }
    valueCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    for (let c = card.startCol; c <= card.endCol; c++) {
      const topCell = labelRow.getCell(c);
      const bottomCell = valueRow.getCell(c);
      topCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgColor } };
      bottomCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgColor } };

      topCell.border = {
        top: { style: 'thin', color: { argb: EXCEL_COLORS.KPI_BORDER } },
        left: c === card.startCol ? { style: 'thin', color: { argb: EXCEL_COLORS.KPI_BORDER } } : undefined,
        right: c === card.endCol ? { style: 'thin', color: { argb: EXCEL_COLORS.KPI_BORDER } } : undefined,
      };
      bottomCell.border = {
        bottom: { style: 'thin', color: { argb: EXCEL_COLORS.KPI_BORDER } },
        left: c === card.startCol ? { style: 'thin', color: { argb: EXCEL_COLORS.KPI_BORDER } } : undefined,
        right: c === card.endCol ? { style: 'thin', color: { argb: EXCEL_COLORS.KPI_BORDER } } : undefined,
      };
    }
  }

  ws.getRow(startRow + 2).height = EXCEL_ROW_HEIGHT.SPACER;
  return startRow + 3;
}

/**
 * Renders a soft-tinted section subheader row across a sheet.
 */
export function renderSectionHeader(
  ws: ExcelJS.Worksheet,
  rowIndex: number,
  title: string,
  colCount: number
): number {
  const lastCol = columnLetter(Math.max(1, colCount));
  ws.mergeCells(`A${rowIndex}:${lastCol}${rowIndex}`);
  const cell = ws.getCell(`A${rowIndex}`);
  cell.value = sanitizeExcelText(title);
  cell.font = {
    name: EXCEL_FONT_NAME,
    size: 11,
    bold: true,
    color: { argb: EXCEL_COLORS.SECTION_TEXT },
  };
  cell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: EXCEL_COLORS.SECTION_BG },
  };
  cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(rowIndex).height = EXCEL_ROW_HEIGHT.SECTION;
  for (let c = 1; c <= colCount; c++) {
    ws.getRow(rowIndex).getCell(c).border = {
      top: { style: 'thin', color: { argb: EXCEL_COLORS.KPI_BORDER } },
      bottom: { style: 'thin', color: { argb: EXCEL_COLORS.KPI_BORDER } },
    };
  }
  return rowIndex + 1;
}

/**
 * Applies a soft pastel semantic pill fill & contrasting ink to a single status cell.
 */
export function applyStatusPill(cell: ExcelJS.Cell, tone: StatusTone): void {
  const map: Record<StatusTone, { bg: string; fg: string; bold: boolean }> = {
    danger: {
      bg: EXCEL_COLORS.STATUS_DANGER_BG,
      fg: EXCEL_COLORS.STATUS_DANGER_TEXT,
      bold: true,
    },
    warning: {
      bg: EXCEL_COLORS.STATUS_WARNING_BG,
      fg: EXCEL_COLORS.STATUS_WARNING_TEXT,
      bold: true,
    },
    success: {
      bg: EXCEL_COLORS.STATUS_SUCCESS_BG,
      fg: EXCEL_COLORS.STATUS_SUCCESS_TEXT,
      bold: false,
    },
    neutral: {
      bg: EXCEL_COLORS.STATUS_NEUTRAL_BG,
      fg: EXCEL_COLORS.STATUS_NEUTRAL_TEXT,
      bold: false,
    },
  };
  const style = map[tone];
  cell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: style.bg },
  };
  cell.font = {
    name: EXCEL_FONT_NAME,
    size: 10,
    bold: style.bold,
    color: { argb: style.fg },
  };
  cell.alignment = { vertical: 'middle', horizontal: 'center' };
}

/**
 * Styles a summary/total footer row with soft petroleum tint and double accounting underline.
 */
export function styleTotalRow(
  row: ExcelJS.Row,
  columns: readonly ColumnSpec[]
): void {
  row.height = EXCEL_ROW_HEIGHT.TOTAL;
  columns.forEach((col, i) => {
    const cell = row.getCell(i + 1);
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: EXCEL_COLORS.TOTAL_BG },
    };
    cell.font = {
      name: EXCEL_FONT_NAME,
      size: 10.5,
      bold: true,
      color: { argb: EXCEL_COLORS.TOTAL_TEXT },
    };
    cell.alignment = { vertical: 'middle', horizontal: col.align };
    if (col.numFmt && cell.value !== null && cell.value !== undefined && cell.value !== '') {
      cell.numFmt = col.numFmt;
    }
    cell.border = {
      top: { style: 'thin', color: { argb: EXCEL_COLORS.BORDER_STRONG } },
      bottom: { style: 'double', color: { argb: EXCEL_COLORS.BORDER_STRONG } },
    };
  });
}

export interface AutoFitOptions {
  columns: readonly ColumnSpec[];
  headerRow: number;
  firstDataRow: number;
  lastDataRow: number;
  totalRow?: number;
  kpiStartRow?: number;
  kpiCards?: readonly KpiCardSpec[];
  hasAutoFilter?: boolean;
  bannerSubtitle?: string;
}

const CHAR_WIDTH_WIDE = 1.32;
const CHAR_WIDTH_UPPER = 1.18;
const CHAR_WIDTH_DIGIT = 1.1;
const CHAR_WIDTH_NARROW = 0.68;
const CHAR_WIDTH_NORMAL = 1.04;
const AUTOFILTER_ARROW_EXTRA_CHARS = 5.5;
const HEADER_PADDING_CHARS = 3.5;
const DATA_CELL_PADDING_CHARS = 4.5;
const TOTAL_CELL_PADDING_CHARS = 5.5;
const LINE_HEIGHT_PT = 15;

function measurePlainTextWidth(text: string): number {
  let width = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ('WMQGOHDU@%—'.includes(ch)) {
      width += CHAR_WIDTH_WIDE;
    } else if (ch >= 'A' && ch <= 'Z') {
      width += CHAR_WIDTH_UPPER;
    } else if ((ch >= '0' && ch <= '9') || '.,-+Rp/'.includes(ch)) {
      width += CHAR_WIDTH_DIGIT;
    } else if ("ilItfjr :;!'|()".includes(ch)) {
      width += CHAR_WIDTH_NARROW;
    } else {
      width += CHAR_WIDTH_NORMAL;
    }
  }
  return width;
}

function measureStyledTextWidth(
  text: string,
  opts: { bold?: boolean; fontSize?: number; indent?: number } = {}
): number {
  if (!text) return 0;
  const fontScale = (opts.fontSize ?? 10.5) / 10.5;
  const boldScale = opts.bold ? 1.12 : 1.0;
  const indentExtra = (opts.indent ?? 0) * 2.4;
  let maxLine = 0;
  for (const line of text.split('\n')) {
    const w = measurePlainTextWidth(line) * fontScale * boldScale + indentExtra;
    if (w > maxLine) maxLine = w;
  }
  return maxLine;
}

function formatNumberForWidth(num: number, numFmt?: string): string {
  if (!Number.isFinite(num)) return '';
  if (numFmt?.includes('Rp')) {
    const abs = Math.abs(Math.round(num)).toLocaleString('id-ID');
    return num < 0 ? `-Rp ${abs}` : `Rp ${abs}`;
  }
  if (numFmt?.includes('%')) {
    return `${(num * 100).toFixed(1)}%`;
  }
  return Math.round(num).toLocaleString('id-ID');
}

function getCellDisplayText(cell: ExcelJS.Cell, fallbackNumFmt?: string): string {
  const val = cell.value;
  if (val === null || val === undefined) return '';
  const fmt = cell.numFmt || fallbackNumFmt;
  if (typeof val === 'number') {
    return formatNumberForWidth(val, fmt);
  }
  if (typeof val === 'object') {
    if ('result' in val && val.result !== undefined && val.result !== null) {
      if (typeof val.result === 'number') {
        return formatNumberForWidth(val.result, fmt);
      }
      return String(val.result);
    }
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map(p => p.text).join('');
    }
    if ('text' in val && typeof val.text === 'string') {
      return val.text;
    }
  }
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  return String(val);
}

function estimateWrappedLines(
  text: string,
  colWidth: number,
  opts: { bold?: boolean; fontSize?: number; indent?: number } = {}
): number {
  if (!text) return 1;
  const fontScale = ((opts.fontSize ?? 10.5) / 10.5) * (opts.bold ? 1.12 : 1.0);
  const indentExtra = (opts.indent ?? 0) * 2.4;
  const usable = Math.max(6, (colWidth - 2.6 - indentExtra) / fontScale);
  let totalLines = 0;

  for (const paragraph of text.split('\n')) {
    if (!paragraph.trim()) {
      totalLines += 1;
      continue;
    }
    let currentLen = 0;
    let lines = 1;
    for (const word of paragraph.split(/\s+/)) {
      const wordW = measurePlainTextWidth(word);
      if (currentLen === 0) {
        if (wordW > usable) {
          lines += Math.ceil(wordW / usable) - 1;
          currentLen = wordW % usable || usable;
        } else {
          currentLen = wordW;
        }
      } else if (currentLen + CHAR_WIDTH_NARROW + wordW <= usable) {
        currentLen += CHAR_WIDTH_NARROW + wordW;
      } else {
        lines += 1;
        if (wordW > usable) {
          lines += Math.ceil(wordW / usable) - 1;
          currentLen = wordW % usable || usable;
        } else {
          currentLen = wordW;
        }
      }
    }
    totalLines += lines;
  }
  return Math.max(1, totalLines);
}

/**
 * Computes true visual auto-fit column widths across headers (including AutoFilter arrows),
 * all data rows, total/summary rows, KPI cards, and banners, then sets exact wrapped row
 * heights so no cell value is ever clipped horizontally (`###`) or vertically.
 */
export function autoFitTableLayout(
  ws: ExcelJS.Worksheet,
  opts: AutoFitOptions
): void {
  const {
    columns,
    headerRow,
    firstDataRow,
    lastDataRow,
    totalRow,
    kpiStartRow,
    kpiCards,
    hasAutoFilter = false,
    bannerSubtitle,
  } = opts;

  const widths = columns.map((col, i) => {
    const headerExtra = hasAutoFilter ? AUTOFILTER_ARROW_EXTRA_CHARS : HEADER_PADDING_CHARS;
    const headerW = measureStyledTextWidth(col.header, { bold: true, fontSize: 10.5 }) + headerExtra;
    const existingW = Number(ws.getColumn(i + 1).width || 0);
    return Math.max(col.minWidth, existingW, headerW);
  });

  // Measure every data row cell (skip full-row merged section/note cells)
  for (let r = firstDataRow; r <= lastDataRow; r++) {
    const row = ws.getRow(r);
    columns.forEach((col, i) => {
      const cell = row.getCell(i + 1);
      if (cell.isMerged) return;
      const text = getCellDisplayText(cell, col.numFmt);
      if (!text) return;
      const cellW =
        measureStyledTextWidth(text, {
          bold: Boolean(cell.font?.bold),
          fontSize: cell.font?.size ?? 10.5,
          indent: cell.alignment?.indent ?? 0,
        }) + DATA_CELL_PADDING_CHARS;
      if (cellW > widths[i]) {
        widths[i] = cellW;
      }
    });
  }

  // Measure total/footer row cells (bold values like "Rp 1.250.000.000" or "TOTAL (250 SKU)")
  if (totalRow !== undefined) {
    const tRow = ws.getRow(totalRow);
    columns.forEach((col, i) => {
      const cell = tRow.getCell(i + 1);
      const text = getCellDisplayText(cell, col.numFmt);
      if (!text) return;
      const cellW =
        measureStyledTextWidth(text, {
          bold: true,
          fontSize: cell.font?.size ?? 10.5,
          indent: cell.alignment?.indent ?? 0,
        }) + TOTAL_CELL_PADDING_CHARS;
      if (cellW > widths[i]) {
        widths[i] = cellW;
      }
    });
  }

  // Clamp wrapped long-text columns to maxWidth; allow non-wrapped numeric/code/status columns
  // to expand up to a generous ceiling so numbers never render as "###".
  columns.forEach((col, i) => {
    const ceiling = col.wrapText ? col.maxWidth : Math.max(col.maxWidth, 42);
    widths[i] = Math.ceil(Math.max(col.minWidth, Math.min(ceiling, widths[i])) * 10) / 10;
  });

  // Ensure KPI cards fit cleanly inside their single or merged column spans
  if (kpiCards && kpiStartRow !== undefined) {
    for (const card of kpiCards) {
      const startIdx = Math.max(0, card.startCol - 1);
      const endIdx = Math.min(columns.length - 1, card.endCol - 1);
      if (endIdx < startIdx) continue;

      const labelW = measureStyledTextWidth(card.label, { bold: true, fontSize: 8.5, indent: 1 }) + 3;
      const valueCell = ws.getRow(kpiStartRow + 1).getCell(card.startCol);
      const valText = getCellDisplayText(valueCell, card.numFmt);
      const valW = measureStyledTextWidth(valText, { bold: true, fontSize: 12, indent: 1 }) + 4;
      const requiredW = Math.max(labelW, valW);

      let spanW = 0;
      for (let c = startIdx; c <= endIdx; c++) spanW += widths[c];
      if (requiredW > spanW) {
        const extraPerCol = (requiredW - spanW) / (endIdx - startIdx + 1);
        for (let c = startIdx; c <= endIdx; c++) {
          widths[c] = Math.ceil((widths[c] + extraPerCol) * 10) / 10;
        }
      }
    }
  }

  // Ensure narrow tables still fit banner subtitle comfortably without horizontal cutoff
  if (bannerSubtitle && columns.length > 0) {
    const neededBannerW = measureStyledTextWidth(bannerSubtitle, { fontSize: 9.5, indent: 1 }) + 4;
    const totalSheetW = widths.reduce((sum, w) => sum + w, 0);
    if (neededBannerW > totalSheetW) {
      const deficit = neededBannerW - totalSheetW;
      const targetIdx = columns.findIndex(c => c.wrapText);
      const expandIdx = targetIdx >= 0 ? targetIdx : columns.length - 1;
      widths[expandIdx] = Math.ceil((widths[expandIdx] + deficit) * 10) / 10;
    }
  }

  // Apply final widths
  widths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });

  // Recompute exact wrapped row heights using final locked widths
  const hRow = ws.getRow(headerRow);
  let maxHeaderLines = 1;
  columns.forEach((col, i) => {
    const usableHeaderW = Math.max(6, widths[i] - (hasAutoFilter ? 2.2 : 0));
    const lines = estimateWrappedLines(col.header, usableHeaderW, { bold: true, fontSize: 10.5 });
    if (lines > maxHeaderLines) maxHeaderLines = lines;
  });
  hRow.height = EXCEL_ROW_HEIGHT.HEADER + (maxHeaderLines - 1) * LINE_HEIGHT_PT;

  for (let r = firstDataRow; r <= lastDataRow; r++) {
    const row = ws.getRow(r);
    if (row.getCell(1).isMerged) continue;
    let maxLines = 1;
    columns.forEach((col, i) => {
      if (!col.wrapText) return;
      const cell = row.getCell(i + 1);
      if (cell.isMerged) return;
      const text = getCellDisplayText(cell, col.numFmt);
      if (!text) return;
      const lines = estimateWrappedLines(text, widths[i], {
        bold: Boolean(cell.font?.bold),
        fontSize: cell.font?.size ?? 10.5,
        indent: cell.alignment?.indent ?? 0,
      });
      if (lines > maxLines) maxLines = lines;
    });
    row.height = EXCEL_ROW_HEIGHT.DATA + (maxLines - 1) * LINE_HEIGHT_PT;
  }

  if (totalRow !== undefined) {
    const tRow = ws.getRow(totalRow);
    let maxTotalLines = 1;
    columns.forEach((col, i) => {
      if (!col.wrapText) return;
      const cell = tRow.getCell(i + 1);
      const text = getCellDisplayText(cell, col.numFmt);
      if (!text) return;
      const lines = estimateWrappedLines(text, widths[i], { bold: true, fontSize: 10.5 });
      if (lines > maxTotalLines) maxTotalLines = lines;
    });
    tRow.height = EXCEL_ROW_HEIGHT.TOTAL + (maxTotalLines - 1) * LINE_HEIGHT_PT;
  }
}

/**
 * Applies full ergonomic formatting to a tabular dataset:
 * - Petroleum table header (30pt)
 * - Generous 24pt zebra-striped data rows with minimal horizontal hairline borders
 * - Auto-fitted column widths (clamped to min/max)
 * - Frozen panes right beneath the header row
 * - AutoFilter across the data range
 * - A4 landscape print setup with repeating header rows
 */
export function styleDataTable(
  ws: ExcelJS.Worksheet,
  opts: {
    headerRow: number;
    firstDataRow: number;
    lastDataRow: number;
    totalRow?: number;
    kpiStartRow?: number;
    kpiCards?: readonly KpiCardSpec[];
    bannerSubtitle?: string;
    columns: readonly ColumnSpec[];
    freeze?: boolean;
    autoFilter?: boolean;
    showGridLines?: boolean;
    landscape?: boolean;
    preserveCustomCellStyles?: (rowIdx: number, colIdx: number) => boolean;
  }
): void {
  const {
    headerRow,
    firstDataRow,
    lastDataRow,
    totalRow,
    kpiStartRow,
    kpiCards,
    bannerSubtitle,
    columns,
    freeze = true,
    autoFilter = true,
    showGridLines = false,
    landscape = true,
  } = opts;

  const hRow = ws.getRow(headerRow);
  hRow.height = EXCEL_ROW_HEIGHT.HEADER;
  columns.forEach((col, i) => {
    const cell = hRow.getCell(i + 1);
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
    cell.alignment = {
      vertical: 'middle',
      horizontal: col.align,
      wrapText: true,
    };
    cell.border = {
      bottom: { style: 'medium', color: { argb: EXCEL_COLORS.BORDER_STRONG } },
    };
  });

  for (let r = firstDataRow; r <= lastDataRow; r++) {
    const row = ws.getRow(r);
    const isEven = (r - firstDataRow) % 2 === 1;
    const zebraBg = isEven ? EXCEL_COLORS.ZEBRA_EVEN : EXCEL_COLORS.ZEBRA_ODD;

    columns.forEach((col, i) => {
      const colIdx = i + 1;
      const cell = row.getCell(colIdx);
      const keepCustom = opts.preserveCustomCellStyles?.(r, colIdx) ?? false;

      if (!keepCustom) {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: zebraBg },
        };
        cell.font = {
          name: EXCEL_FONT_NAME,
          size: 10.5,
          color: { argb: col.secondary ? EXCEL_COLORS.INK_SECONDARY : EXCEL_COLORS.INK_PRIMARY },
        };
        cell.alignment = {
          vertical: 'middle',
          horizontal: col.align,
          wrapText: Boolean(col.wrapText),
        };
      }

      if (col.numFmt) {
        cell.numFmt = col.numFmt;
      }

      cell.border = {
        bottom: { style: 'thin', color: { argb: EXCEL_COLORS.BORDER_ROW } },
      };
    });

    row.height = EXCEL_ROW_HEIGHT.DATA;
  }

  const filterActive = autoFilter && lastDataRow >= firstDataRow;

  autoFitTableLayout(ws, {
    columns,
    headerRow,
    firstDataRow,
    lastDataRow,
    totalRow,
    kpiStartRow,
    kpiCards,
    hasAutoFilter: filterActive,
    bannerSubtitle,
  });

  ws.views = [
    {
      state: freeze ? 'frozen' : 'normal',
      ySplit: freeze ? headerRow : 0,
      showGridLines,
    },
  ];

  if (filterActive) {
    ws.autoFilter = {
      from: { row: headerRow, column: 1 },
      to: { row: lastDataRow, column: columns.length },
    };
  }

  ws.pageSetup = {
    paperSize: 9, // A4
    orientation: landscape ? 'landscape' : 'portrait',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printTitlesRow: `1:${headerRow}`,
    margins: {
      left: 0.4,
      right: 0.4,
      top: 0.5,
      bottom: 0.5,
      header: 0.25,
      footer: 0.25,
    },
  };
}

/**
 * Serializes an ExcelJS workbook into a Node Buffer.
 */
export async function workbookToBuffer(workbook: ExcelJS.Workbook): Promise<Buffer> {
  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

/**
 * Serializes an ExcelJS workbook into a secure downloadable NextResponse.
 */
export async function workbookToResponse(
  workbook: ExcelJS.Workbook,
  filename: string
): Promise<NextResponse> {
  const safeFilename = filename.replace(/[^a-zA-Z0-9._-]+/g, '_');
  const buffer = await workbookToBuffer(workbook);
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': EXCEL_CONTENT_TYPE,
      'Content-Disposition': `attachment; filename="${safeFilename}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
