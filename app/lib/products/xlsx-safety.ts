const EOCD_SIGNATURE = 0x06054b50;
const CDH_SIGNATURE = 0x02014b50;
const MAX_EOCD_SEARCH_BYTES = 65_557; // 22-byte EOCD + max 65,535-byte comment
const MAX_ZIP_ENTRIES = 100;
const MAX_UNCOMPRESSED_BYTES = 20 * 1024 * 1024; // 20 MB total uncompressed ceiling
const MAX_COMPRESSION_RATIO = 100;

export type XlsxSafetyResult =
  | { ok: true; entryCount: number; totalUncompressedBytes: number }
  | { ok: false; status: 400 | 413; message: string };

function isUnsafeEntryName(name: string): boolean {
  if (!name || name.includes('\0')) return true;
  if (name.startsWith('/') || name.startsWith('\\')) return true;
  if (/^[a-zA-Z]:/.test(name)) return true;
  const segments = name.split(/[/\\]/);
  return segments.some(seg => seg === '..');
}

/**
 * Inspects a `.xlsx` (ZIP) buffer's Central Directory headers before passing it to ExcelJS,
 * blocking zip bombs, excessive entry counts, high compression ratios, and path traversal names.
 *
 * @param buffer - Raw uploaded `.xlsx` file buffer (ZIP magic already verified).
 * @returns Safety check summary or an HTTP-ready error verdict.
 * @example
 * const check = inspectXlsxZipSafety(buffer);
 * if (!check.ok) return apiError('validation_error', check.message, check.status);
 */
export function inspectXlsxZipSafety(buffer: Buffer): XlsxSafetyResult {
  if (buffer.length < 22) {
    return { ok: false, status: 400, message: 'Struktur arsip Excel (.xlsx) tidak lengkap atau rusak.' };
  }

  const searchStart = Math.max(0, buffer.length - MAX_EOCD_SEARCH_BYTES);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= searchStart; i -= 1) {
    if (buffer.readUInt32LE(i) === EOCD_SIGNATURE) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    return { ok: false, status: 400, message: 'Header direktori Excel (.xlsx) tidak ditemukan.' };
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (totalEntries === 0 || totalEntries === 0xffff) {
    return { ok: false, status: 400, message: 'Arsip Excel (.xlsx) kosong atau menggunakan format ZIP64 yang tidak didukung.' };
  }
  if (totalEntries > MAX_ZIP_ENTRIES) {
    return {
      ok: false,
      status: 413,
      message: `Arsip Excel berisi terlalu banyak komponen (${totalEntries} > ${MAX_ZIP_ENTRIES}).`,
    };
  }
  if (cdOffset + cdSize > buffer.length) {
    return { ok: false, status: 400, message: 'Ukuran direktori arsip Excel (.xlsx) tidak valid.' };
  }

  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== CDH_SIGNATURE) {
      return { ok: false, status: 400, message: 'Entri arsip Excel (.xlsx) rusak.' };
    }

    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const fileNameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);

    const nameEnd = cursor + 46 + fileNameLen;
    if (nameEnd > buffer.length) {
      return { ok: false, status: 400, message: 'Nama entri arsip Excel (.xlsx) terpotong.' };
    }

    const entryName = buffer.subarray(cursor + 46, nameEnd).toString('utf8');
    if (isUnsafeEntryName(entryName)) {
      return { ok: false, status: 400, message: 'Arsip Excel (.xlsx) memuat jalur file tidak aman.' };
    }

    // Reject ZIP64 sentinel sizes
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff) {
      return { ok: false, status: 413, message: 'File Excel ZIP64 melebihi batas aman server.' };
    }

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
      return {
        ok: false,
        status: 413,
        message: 'Ukuran isi Excel setelah diekstrak melebihi batas aman 20 MB.',
      };
    }

    if (compressedSize > 0 && uncompressedSize / compressedSize > MAX_COMPRESSION_RATIO && uncompressedSize > 1_048_576) {
      return {
        ok: false,
        status: 413,
        message: 'Rasio kompresi file Excel tidak wajar (terindikasi zip bomb).',
      };
    }

    cursor = nameEnd + extraLen + commentLen;
  }

  return { ok: true, entryCount: totalEntries, totalUncompressedBytes: totalUncompressed };
}
