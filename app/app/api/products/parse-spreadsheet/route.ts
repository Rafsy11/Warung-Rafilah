import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, requireRole } from '@/lib/rbac';
import { enforceRateLimit } from '@/lib/rate-limiter';
import { apiError } from '@/lib/api/response';
import { parseProductsXlsxBuffer } from '@/lib/exports/products-workbook';
import { inspectXlsxZipSafety } from '@/lib/products/xlsx-safety';

const MAX_SPREADSHEET_BYTES = 5 * 1024 * 1024; // 5 MB safety limit
const ZIP_MAGIC_BYTES = [0x50, 0x4b, 0x03, 0x04];

function hasZipSignature(buf: Buffer): boolean {
  if (buf.length < ZIP_MAGIC_BYTES.length) return false;
  return ZIP_MAGIC_BYTES.every((byte, idx) => buf[idx] === byte);
}

/**
 * POST /api/products/parse-spreadsheet
 * Parses an uploaded `.xlsx` file (owner-only, max 5 MB, ZIP magic verified)
 * into validated product preview rows ready for `POST /api/products/import-csv`.
 */
export async function POST(req: NextRequest) {
  const { errorResponse } = requireAuth(req);
  if (errorResponse) return errorResponse;

  const forbidden = requireRole(req, ['owner']);
  if (forbidden) return forbidden;

  const rateLimited = enforceRateLimit(req, 'API_WRITE', '/api/products/parse-spreadsheet');
  if (rateLimited) return rateLimited;

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return apiError('bad_request', 'Unggahan harus menggunakan format multipart/form-data.', 400);
  }

  const file = formData.get('file');
  if (!(file instanceof File)) {
    return apiError('validation_error', 'File Excel (.xlsx) tidak ditemukan.', 400);
  }

  if (file.size === 0) {
    return apiError('validation_error', 'File Excel kosong.', 400);
  }

  if (file.size > MAX_SPREADSHEET_BYTES) {
    return apiError('payload_too_large', 'Ukuran file maksimal 5 MB.', 413);
  }

  try {
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    if (!hasZipSignature(buffer)) {
      return apiError(
        'validation_error',
        'Format file tidak valid. Pastikan Anda mengunggah file Excel (.xlsx) asli.',
        400
      );
    }

    const safety = inspectXlsxZipSafety(buffer);
    if (!safety.ok) {
      return apiError('validation_error', safety.message, safety.status);
    }

    const parsed = await parseProductsXlsxBuffer(buffer);
    return NextResponse.json(parsed);
  } catch (err) {
    console.error('POST /api/products/parse-spreadsheet error:', err instanceof Error ? err.message : err);
    return apiError('validation_error', 'File Excel gagal dibaca. Gunakan Template Excel Fahinex.', 400);
  }
}
