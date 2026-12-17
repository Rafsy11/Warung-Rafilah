/**
 * Shared typed client-side HTTP wrapper following Modern Web Guidance:
 * - Combines caller AbortSignal with AbortSignal.timeout() via AbortSignal.any()
 * - Preserves original error causes (`new ApiError(..., { cause })`)
 * - Normalizes both structured `{ error: { code, message } }` and legacy `{ error: string }` envelopes
 * - Redirects cleanly to `/login` on 401 session expiration (unless opted out)
 */

const DEFAULT_TIMEOUT_MS = 15_000;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly payload?: unknown;

  constructor(
    message: string,
    options: { status: number; code: string; details?: unknown; payload?: unknown; cause?: unknown }
  ) {
    super(message, { cause: options.cause });
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
    this.details = options.details;
    this.payload = options.payload;
  }
}

export interface ApiFetchOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  timeoutMs?: number;
  redirectOnUnauthorized?: boolean;
}

/**
 * Extracts a human-readable message and machine code from any Fahinex API error body.
 *
 * @param payload - Parsed JSON response payload.
 * @param fallbackMessage - Default message if none is present in the payload.
 * @returns Normalized `{ code, message, details }`.
 * @example
 * const parsed = extractApiError(json, 'Permintaan gagal.');
 */
export function extractApiError(
  payload: unknown,
  fallbackMessage = 'Terjadi kesalahan saat menghubungi server.'
): { code: string; message: string; details?: unknown } {
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    if (record.error && typeof record.error === 'object') {
      const errObj = record.error as Record<string, unknown>;
      return {
        code: typeof errObj.code === 'string' ? errObj.code : 'api_error',
        message: typeof errObj.message === 'string' && errObj.message ? errObj.message : fallbackMessage,
        details: errObj.details,
      };
    }
    if (typeof record.error === 'string' && record.error) {
      return {
        code: typeof record.code === 'string' ? record.code : 'api_error',
        message: record.error,
        details: record.details,
      };
    }
    if (typeof record.message === 'string' && record.message) {
      return { code: 'api_error', message: record.message };
    }
  }
  return { code: 'api_error', message: fallbackMessage };
}

function buildCombinedSignal(userSignal?: AbortSignal | null, timeoutMs = DEFAULT_TIMEOUT_MS): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!userSignal) return timeoutSignal;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([userSignal, timeoutSignal]);
  }
  return userSignal;
}

/**
 * Performs a typed JSON request against the Fahinex POS backend API.
 *
 * @param url - API path (e.g. `/api/products?limit=100`).
 * @param options - Request options including JSON `body`, `signal`, and `timeoutMs`.
 * @returns Parsed JSON payload typed as `T`.
 * @example
 * const data = await apiFetch<{ items: Product[] }>('/api/products', { signal: controller.signal });
 */
export async function apiFetch<T = unknown>(url: string, options: ApiFetchOptions = {}): Promise<T> {
  const {
    body,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    redirectOnUnauthorized = true,
    signal,
    headers,
    ...rest
  } = options;

  const finalHeaders = new Headers(headers);
  let serializedBody: BodyInit | undefined;

  if (body !== undefined && body !== null) {
    if (typeof body === 'string' || body instanceof FormData || body instanceof Blob) {
      serializedBody = body;
    } else {
      if (!finalHeaders.has('Content-Type')) {
        finalHeaders.set('Content-Type', 'application/json');
      }
      serializedBody = JSON.stringify(body);
    }
  }

  let res: Response;
  try {
    res = await fetch(url, {
      ...rest,
      headers: finalHeaders,
      body: serializedBody,
      signal: buildCombinedSignal(signal, timeoutMs),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const isTimeout = err instanceof DOMException && err.name === 'TimeoutError';
    throw new ApiError(
      isTimeout ? 'Permintaan ke server melebihi batas waktu.' : 'Koneksi ke server bermasalah.',
      { status: 0, code: isTimeout ? 'timeout' : 'network_error', cause: err }
    );
  }

  let json: unknown = null;
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      json = await res.json();
    } catch {
      json = null;
    }
  }

  if (res.status === 401 && redirectOnUnauthorized && typeof window !== 'undefined' && window.location.pathname !== '/login') {
    const nextPath = `${window.location.pathname}${window.location.search}`;
    const loginUrl = new URL('/login', window.location.origin);
    loginUrl.searchParams.set('next', nextPath);
    window.dispatchEvent(new CustomEvent('fahinex:unauthorized', { detail: { loginUrl: loginUrl.toString() } }));
    window.location.href = loginUrl.toString();
  }

  if (!res.ok) {
    const extracted = extractApiError(json, `Permintaan gagal (HTTP ${res.status}).`);
    throw new ApiError(extracted.message, {
      status: res.status,
      code: extracted.code,
      details: extracted.details,
      payload: json,
    });
  }

  return json as T;
}
