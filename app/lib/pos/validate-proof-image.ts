export const MAX_PROOF_IMAGE_BYTES = 450 * 1024;
const ALLOWED_PROOF_DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/;

export type AllowedImageSubtype = 'jpeg' | 'png' | 'webp';

export interface ProofImageValidationResult {
  ok: true;
  dataUrl: string;
  mimeType: `image/${AllowedImageSubtype}`;
  byteSize: number;
}

export interface ProofImageValidationError {
  ok: false;
  message: string;
}

/**
 * Checks whether decoded image bytes start with the real magic signature for `subtype`.
 * Prevents spoofed non-image payloads disguised with a `data:image/...;base64,` prefix.
 *
 * @param base64Payload - Base64 payload segment without the data URL prefix.
 * @param subtype - Declared MIME subtype (`jpeg`, `png`, or `webp`).
 * @returns `true` if magic bytes match the declared image format.
 * @example
 * hasMatchingImageMagicBytes(payload, 'png');
 */
export function hasMatchingImageMagicBytes(
  base64Payload: string,
  subtype: AllowedImageSubtype
): boolean {
  const head = Buffer.from(base64Payload.slice(0, 24), 'base64');
  if (subtype === 'png') {
    return (
      head.length >= 8 &&
      head[0] === 0x89 &&
      head[1] === 0x50 &&
      head[2] === 0x4e &&
      head[3] === 0x47 &&
      head[4] === 0x0d &&
      head[5] === 0x0a &&
      head[6] === 0x1a &&
      head[7] === 0x0a
    );
  }
  if (subtype === 'jpeg') {
    return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  }
  if (subtype === 'webp') {
    return (
      head.length >= 12 &&
      head.subarray(0, 4).toString('ascii') === 'RIFF' &&
      head.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

/**
 * Validates a base64 data URL for proof-of-receipt photos uploaded on warehouse stock-in.
 * Strictly allows `image/jpeg`, `image/png`, or `image/webp`, verifies decoded magic bytes,
 * and caps decoded size at 450 KB.
 *
 * @param raw - Unknown client-supplied value expected to be a data URL string.
 * @returns Validated metadata or a user-facing Indonesian validation error.
 * @example
 * const res = validateProofImageDataUrl(body.proofImageData);
 * if (!res.ok) return apiError('validation_error', res.message, 400);
 */
export function validateProofImageDataUrl(
  raw: unknown
): ProofImageValidationResult | ProofImageValidationError {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { ok: false, message: 'Foto bukti penerimaan barang wajib dilampirkan.' };
  }
  const trimmed = raw.trim();
  const match = ALLOWED_PROOF_DATA_URL_RE.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      message: 'Format foto bukti tidak valid. Gunakan gambar JPG, PNG, atau WebP.',
    };
  }

  const subtype = match[1] as AllowedImageSubtype;
  const base64Payload = match[2];
  const padding = base64Payload.endsWith('==') ? 2 : base64Payload.endsWith('=') ? 1 : 0;
  const byteSize = Math.floor((base64Payload.length * 3) / 4) - padding;

  if (!Number.isFinite(byteSize) || byteSize <= 0) {
    return { ok: false, message: 'Isi file foto bukti tidak dapat dibaca.' };
  }
  if (byteSize > MAX_PROOF_IMAGE_BYTES) {
    return {
      ok: false,
      message: 'Ukuran foto bukti melebihi batas 450 KB. Ambil ulang atau kompres gambar.',
    };
  }
  if (!hasMatchingImageMagicBytes(base64Payload, subtype)) {
    return {
      ok: false,
      message: 'Isi file gambar tidak cocok dengan format JPG, PNG, atau WebP.',
    };
  }

  return {
    ok: true,
    dataUrl: trimmed,
    mimeType: `image/${subtype}`,
    byteSize,
  };
}
