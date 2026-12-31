export interface XTransportResponse {
  status: number;
  payload: unknown;
  retryAfterMs?: number;
  rateLimit?: { limit: string | null; remaining: string | null; reset: string | null };
}

export interface XReadTransport {
  /** GET only. The implementation fixes the origin and never follows redirects with an Authorization header. */
  get(path: string, params: URLSearchParams, accessToken: string, timeoutMs?: number): Promise<XTransportResponse>;
}

export type XTransportFailure = 'timeout' | 'network' | 'response_too_large' | 'invalid_json';

export class XTransportError extends Error {
  constructor(readonly failure: XTransportFailure) {
    super(`X read transport failed: ${failure}`);
    this.name = 'XTransportError';
  }
}

const X_API_ORIGIN = 'https://api.x.com';
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_TIMEOUT_MS = 10_000;

function retryAfterMs(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(Math.ceil(seconds * 1000), 60 * 60_000);
  const date = Date.parse(value);
  if (!Number.isFinite(date)) return undefined;
  return Math.min(Math.max(0, date - now), 60 * 60_000);
}

function rateLimitResetDelayMs(value: string | null, now = Date.now()): number | undefined {
  if (!value || !/^\d{1,12}$/.test(value)) return undefined;
  const resetAt = Number(value) * 1000;
  if (!Number.isSafeInteger(resetAt)) return undefined;
  return Math.min(Math.max(0, resetAt - now), 60 * 60_000);
}

async function readBoundedBody(response: Response): Promise<string> {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_RESPONSE_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new XTransportError('response_too_large');
  }
  if (!response.body) return '';

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new XTransportError('response_too_large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/** Bounded X API v2 GET transport. It has no retry, write, or alternate-cache behavior. */
export class FetchXReadTransport implements XReadTransport {
  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async get(path: string, params: URLSearchParams, accessToken: string, timeoutMs = MAX_TIMEOUT_MS): Promise<XTransportResponse> {
    if (!path.startsWith('/2/') || path.startsWith('//') || path.includes('..') || /[?#]/.test(path)) {
      throw new XTransportError('network');
    }
    const url = new URL(path, X_API_ORIGIN);
    if (url.origin !== X_API_ORIGIN || !accessToken || accessToken.length > 16_384) {
      throw new XTransportError('network');
    }
    params.forEach((value, key) => url.searchParams.set(key, value));

    const boundedTimeoutMs = Number.isSafeInteger(timeoutMs) ? Math.max(1_000, Math.min(MAX_TIMEOUT_MS, timeoutMs)) : MAX_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), boundedTimeoutMs);
    try {
      const response = await this.fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
      });
      const text = await readBoundedBody(response);
      let payload: unknown = {};
      if (text) {
        try { payload = JSON.parse(text) as unknown; }
        catch {
          if (response.ok) throw new XTransportError('invalid_json');
          payload = { detail: text.slice(0, 1_200) };
        }
      }
      const retry = retryAfterMs(response.headers.get('retry-after'))
        ?? rateLimitResetDelayMs(response.headers.get('x-rate-limit-reset'));
      return {
        status: response.status,
        payload,
        ...(retry === undefined ? {} : { retryAfterMs: retry }),
        rateLimit: {
          limit: response.headers.get('x-rate-limit-limit'),
          remaining: response.headers.get('x-rate-limit-remaining'),
          reset: response.headers.get('x-rate-limit-reset'),
        },
      };
    } catch (error) {
      if (error instanceof XTransportError) throw error;
      if (controller.signal.aborted) throw new XTransportError('timeout');
      throw new XTransportError('network');
    } finally {
      clearTimeout(timer);
    }
  }
}
