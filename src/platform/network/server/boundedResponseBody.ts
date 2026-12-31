/** Complete binary packets with a whole-body deadline, not a resetting idle timer. */
export async function readBoundedResponseBody(response: Response, maxBytes: number, options: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<ArrayBuffer> {
  const timeoutMs = options.timeoutMs ?? 12_000;
  const cancel = () => { void response.body?.cancel().catch(() => undefined); };
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    cancel(); throw new RangeError('Invalid response byte limit or deadline');
  }
  if (options.signal?.aborted) { cancel(); options.signal.throwIfAborted(); }
  if (Number(response.headers.get('content-length')) > maxBytes) { cancel(); throw new Error('Response is too large'); }
  const reader = response.body?.getReader();
  if (!reader) return new ArrayBuffer(0);
  let timer: ReturnType<typeof setTimeout>;
  let onAbort: (() => void) | undefined;
  let ended = false;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DOMException('Response body timed out', 'TimeoutError')), timeoutMs);
    onAbort = () => reject(options.signal?.reason || new DOMException('Request cancelled', 'AbortError'));
    options.signal?.addEventListener('abort', onAbort, { once: true });
  });
  const chunks: Uint8Array[] = [];
  let total = 0;
  const started = performance.now();
  const checkDeadline = () => { if(performance.now()-started >= timeoutMs) throw new DOMException('Response body timed out','TimeoutError'); };
  try {
    while (true) {
      checkDeadline();
      const { done, value } = await Promise.race([reader.read(), deadline]);
      checkDeadline();
      options.signal?.throwIfAborted();
      if (done) { ended = true; break; }
      if (!value?.byteLength) continue;
      total += value.byteLength;
      if (total > maxBytes) throw new Error('Response is too large');
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    checkDeadline();
    return bytes.buffer;
  } finally {
    clearTimeout(timer!);
    if (onAbort) options.signal?.removeEventListener('abort', onAbort);
    if (!ended) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
