import { MAX_PROOF_IMAGE_BYTES } from './validate-proof-image';

const MAX_EDGE_PX = 1024;
const PRIMARY_JPEG_QUALITY = 0.72;
const FALLBACK_JPEG_QUALITY = 0.52;
const MIN_EDGE_FALLBACK_PX = 768;

export interface CompressedProofImage {
  dataUrl: string;
  byteSize: number;
}

function estimateBase64Bytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return 0;
  const payload = dataUrl.slice(commaIdx + 1);
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  return Math.floor((payload.length * 3) / 4) - padding;
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Gambar tidak dapat dibaca. Pilih file JPG, PNG, atau WebP yang valid.'));
    };
    img.src = objectUrl;
  });
}

function renderScaledJpeg(img: HTMLImageElement, maxEdge: number, quality: number): string {
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  const scale = Math.min(1, maxEdge / Math.max(width, height, 1));
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser tidak mendukung pemrosesan gambar.');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
  return canvas.toDataURL('image/jpeg', quality);
}

/**
 * Compresses a camera or gallery image in the browser to a compact JPEG data URL
 * guaranteed to fit within `MAX_PROOF_IMAGE_BYTES` (450 KB) when feasible.
 *
 * @param file - Selected `File` from `<input type="file" accept="image/*" capture="environment" />`.
 * @returns Compressed JPEG data URL and estimated decoded byte size.
 * @example
 * const compressed = await compressProofImage(file);
 */
export async function compressProofImage(file: File): Promise<CompressedProofImage> {
  if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') {
    throw new Error('Format file tidak didukung. Pilih foto JPG, PNG, atau WebP.');
  }

  const img = await loadImageFromFile(file);
  let dataUrl = renderScaledJpeg(img, MAX_EDGE_PX, PRIMARY_JPEG_QUALITY);
  let byteSize = estimateBase64Bytes(dataUrl);

  if (byteSize > MAX_PROOF_IMAGE_BYTES) {
    dataUrl = renderScaledJpeg(img, MIN_EDGE_FALLBACK_PX, FALLBACK_JPEG_QUALITY);
    byteSize = estimateBase64Bytes(dataUrl);
  }

  if (byteSize <= 0 || byteSize > MAX_PROOF_IMAGE_BYTES) {
    throw new Error('Ukuran foto terlalu besar setelah dikompres. Coba ambil ulang foto lebih dekat.');
  }

  return { dataUrl, byteSize };
}
