/**
 * RFC 4180 + formula-injection-safe CSV serializer and Blob downloader.
 * Replaces fragile `encodeURI("data:text/csv...")` links that truncate on `#` and corrupt Excel UTF-8.
 */

const UTF8_BOM = '\uFEFF';

/**
 * Escapes a single CSV cell value per RFC 4180 and neutralizes spreadsheet formula injection (`=`, `+`, `-`, `@`).
 *
 * @param value - Cell value (string, number, null, or undefined).
 * @returns Escaped CSV cell string.
 * @example
 * escapeCsvCell('=CMD()'); // "'=CMD()"
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = String(value ?? '');
  // Prefix leading formula trigger chars with an apostrophe, preserving pure negative numbers (e.g., -15000).
  const isNegativeNumeric = /^-\d+(\.\d+)?$/.test(raw);
  const formulaSafe = !isNegativeNumeric && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(formulaSafe)) {
    return `"${formulaSafe.replaceAll('"', '""')}"`;
  }
  return formulaSafe;
}

/**
 * Serializes a 2D array of rows into RFC 4180 CSV text with optional UTF-8 BOM.
 *
 * @param rows - Array of rows (each row is an array of cell values).
 * @param includeBom - Prefix with UTF-8 BOM for Microsoft Excel compatibility (default `true`).
 * @returns Serialized CSV content string.
 * @example
 * const csv = serializeCsvRows([['Nama', 'Harga'], ['Kopi #1', 5000]]);
 */
export function serializeCsvRows(
  rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>,
  includeBom = true
): string {
  const body = rows.map(row => row.map(escapeCsvCell).join(',')).join('\r\n');
  return includeBom ? `${UTF8_BOM}${body}` : body;
}

/**
 * Triggers a browser file download for RFC 4180 CSV rows using `Blob` + `URL.createObjectURL`.
 *
 * @param filename - Suggested `.csv` file name.
 * @param rows - 2D array of rows to export.
 * @example
 * downloadCsv('Laporan_POS.csv', [['Tanggal', 'Omset'], ['2026-05-01', 150000]]);
 */
export function downloadCsv(
  filename: string,
  rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>
): void {
  const csv = serializeCsvRows(rows, true);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
