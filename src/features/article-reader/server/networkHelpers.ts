import { safeExternalFetch } from '../../../platform/network/server/safeExternalFetch';
import { readBoundedResponseBody } from '../../../platform/network/server/boundedResponseBody';
import { currentReaderSignal } from './requestScope';
import { CHARSET_SNIFF_BYTES, declaredCharset } from '../../../platform/network/server/declaredCharset';

// BEGIN PRESERVED READER NETWORK HELPERS
const READER_FETCH_USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
];

function sleepMs(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readerSafeExternalFetch(rawUrl: string, init: RequestInit = {}, options: { timeoutMs?: number; maxRedirects?: number } = {}) {
  const signal = init.signal || currentReaderSignal();
  signal?.throwIfAborted();
  let lastResult: { response: Response; finalUrl: string } | null = null;
  for (let attempt = 0; attempt < READER_FETCH_USER_AGENTS.length; attempt += 1) {
    signal?.throwIfAborted();
    const headers = new Headers(init.headers || {});
    headers.set("User-Agent", READER_FETCH_USER_AGENTS[attempt]);
    try {
      const result = await safeExternalFetch(rawUrl, { ...init, headers, signal }, { ...options, signal, priority: 'foreground' });
      lastResult = result;
      if (result.response.ok || (result.response.status !== 403 && result.response.status !== 502)) {
        return result;
      }
      if (attempt < READER_FETCH_USER_AGENTS.length - 1) void result.response.body?.cancel().catch(() => undefined);
    } catch (error) {
      signal?.throwIfAborted();
      if (attempt === READER_FETCH_USER_AGENTS.length - 1) throw error;
    }
    if (attempt < READER_FETCH_USER_AGENTS.length - 1) await sleepMs(200 * (attempt + 1));
  }
  if (lastResult) return lastResult;
  return safeExternalFetch(rawUrl, { ...init, signal }, { ...options, signal, priority: 'foreground' });
}

async function readLimitedArrayBuffer(response: Response, maxBytes: number, signal?: AbortSignal) {
  return readBoundedResponseBody(response, maxBytes, { signal: signal || currentReaderSignal() });
}

async function readLimitedText(response: Response, maxBytes: number, signal?: AbortSignal) {
  const buffer = await readLimitedArrayBuffer(response, maxBytes, signal);
  return new TextDecoder().decode(buffer);
}

async function readLimitedJson(response: Response, maxBytes: number) {
  const text = await readLimitedText(response, maxBytes);
  return JSON.parse(text);
}

// END PRESERVED READER NETWORK HELPERS
/** Article pages are decoded in their declared character set (UTF-8 when none is
 * declared); ISO-8859-1 pages such as Folha de S.Paulo's lost accented letters. */
async function readLimitedDeclaredText(response: Response, maxBytes: number, signal?: AbortSignal) {
  const bytes = new Uint8Array(await readLimitedArrayBuffer(response, maxBytes, signal));
  return new TextDecoder(declaredCharset(response.headers.get('content-type'), bytes.subarray(0, CHARSET_SNIFF_BYTES))).decode(bytes);
}
export { READER_FETCH_USER_AGENTS, sleepMs, readerSafeExternalFetch, readLimitedArrayBuffer, readLimitedDeclaredText as readLimitedText, readLimitedJson };
