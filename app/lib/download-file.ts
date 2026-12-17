/**
 * Client-side helper to download binary attachments (such as styled `.xlsx` workbooks)
 * from authenticated server endpoints while surfacing structured API error messages.
 */

export type DownloadFileResult =
  | { ok: true; filename: string }
  | { ok: false; error: string };

const REVOKE_URL_DELAY_MS = 1000;

function extractFilenameFromHeader(disposition: string | null, fallback: string): string {
  if (!disposition) return fallback;
  const quoted = disposition.match(/filename="([^"]+)"/i);
  if (quoted?.[1]) return quoted[1];
  const bare = disposition.match(/filename=([^;\s]+)/i);
  if (bare?.[1]) return bare[1].replace(/^["']|["']$/g, '');
  return fallback;
}

/**
 * Fetches a downloadable file from an internal API route and triggers a browser download.
 *
 * @param url - Same-origin API endpoint URL returning a binary attachment.
 * @param fallbackFilename - Suggested file name when `Content-Disposition` is absent.
 * @returns Structured success/error outcome for UI toast feedback.
 * @example
 * const result = await downloadServerFile('/api/exports/products', 'Katalog_Produk.xlsx');
 */
export async function downloadServerFile(
  url: string,
  fallbackFilename: string
): Promise<DownloadFileResult> {
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) {
      let message = 'Gagal mengunduh file spreadsheet.';
      try {
        const body = (await res.json()) as { error?: { message?: string } | string };
        if (typeof body.error === 'string' && body.error) {
          message = body.error;
        } else if (body.error && typeof body.error === 'object' && body.error.message) {
          message = body.error.message;
        }
      } catch {
        // Non-JSON error response
      }
      return { ok: false, error: message };
    }

    const blob = await res.blob();
    const filename = extractFilenameFromHeader(
      res.headers.get('Content-Disposition'),
      fallbackFilename
    );
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    setTimeout(() => URL.revokeObjectURL(objectUrl), REVOKE_URL_DELAY_MS);
    return { ok: true, filename };
  } catch {
    return { ok: false, error: 'Koneksi bermasalah saat mengunduh file Excel.' };
  }
}
