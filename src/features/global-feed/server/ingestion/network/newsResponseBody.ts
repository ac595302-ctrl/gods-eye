import { CHARSET_SNIFF_BYTES, declaredCharset } from '../../../../../platform/network/server/declaredCharset';
/** Release an unused upstream body without waiting on a misbehaving producer. */
export function discardNewsResponse(response: Response) {
  void response.body?.cancel().catch(() => undefined);
}

/**
 * Read the same byte prefix the news parsers historically consumed, decoded in
 * the character set the publisher declared (UTF-8 when none is declared).
 * Decode incrementally: never expand bytes into JS number arrays. The deadline
 * covers the entire body, not an idle interval reset by each arriving chunk.
 */
export async function readLimitedNewsText(
  response: Response,
  maxBytes: number,
  timeoutMs = 6_000,
  signal?: AbortSignal,
): Promise<string> {
  return readNewsText(response, maxBytes, timeoutMs, signal, false);
}

/** Official JSON packets must be complete; never parse a truncated prefix. */
export async function readBoundedNewsJson(response: Response, maxBytes: number, signal?: AbortSignal): Promise<unknown> {
  return JSON.parse(await readNewsText(response, maxBytes, 9_000, signal, true));
}


async function readNewsText(
  response: Response,
  maxBytes: number,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  rejectOversize: boolean,
): Promise<string> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    discardNewsResponse(response);
    throw new RangeError('Invalid news response byte limit or deadline');
  }
  if (signal?.aborted) {
    discardNewsResponse(response);
    signal.throwIfAborted();
  }
  if (rejectOversize && Number(response.headers.get('content-length')) > maxBytes) {
    discardNewsResponse(response);
    throw new Error('Response is too large');
  }
  const reader = response.body?.getReader();
  if (!reader) return '';
  // Hold the first bytes until the declared character set is known.
  let decoder: TextDecoder | undefined;
  const pending: Uint8Array[] = [];
  let pendingBytes = 0;
  const parts: string[] = [];
  const startDecoding = () => {
    const head = new Uint8Array(pendingBytes);
    let offset = 0;
    for (const chunk of pending) { head.set(chunk, offset); offset += chunk.byteLength; }
    decoder = new TextDecoder(declaredCharset(response.headers.get('content-type'), head));
    pending.length = 0;
    if (head.byteLength) parts.push(decoder.decode(head, { stream: true }));
    return decoder;
  };
  let total = 0;
  let reachedEnd = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const started=performance.now();
  const checkDeadline=()=>{if(performance.now()-started>=timeoutMs)throw new DOMException('News response body timed out','TimeoutError');};
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('News response body timed out')), timeoutMs);
    onAbort = () => reject(signal?.reason);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  try {
    // Strict packets read one extra byte to distinguish an exact cap from a
    // truncated JSON value, including when Content-Length is absent or false.
    const readLimit = rejectOversize ? maxBytes + 1 : maxBytes;
    while (total < readLimit) {
      checkDeadline();
      const { done, value } = await Promise.race([reader.read(), deadline]);
      checkDeadline();
      signal?.throwIfAborted();
      if (done) { reachedEnd = true; break; }
      if (!value?.byteLength) continue;
      const chunk = value.subarray(0, readLimit - total);
      total += chunk.byteLength;
      if (rejectOversize && total > maxBytes) throw new Error('Response is too large');
      if (decoder) parts.push(decoder.decode(chunk, { stream: true }));
      else {
        pending.push(chunk);
        pendingBytes += chunk.byteLength;
        if (pendingBytes >= CHARSET_SNIFF_BYTES) startDecoding();
      }
    }
    parts.push((decoder || startDecoding()).decode());
    const text=parts.join('');checkDeadline();return text;
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
    // Exact-cap responses also need cancellation: no subsequent read will
    // consume EOF, and the upstream may still be sending bytes indefinitely.
    if (!reachedEnd) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** Kept for callers and tests that name the News reader. */
export { declaredCharset as newsResponseCharset };
