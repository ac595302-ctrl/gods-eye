/** A query-owned request deadline, including response-body parsing. */
export async function runMapSearchRequest<T>(
  owner: AbortSignal,
  timeoutMs: number,
  request: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  owner.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort(owner.reason);
  owner.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(new DOMException('Map search timed out', 'TimeoutError')), timeoutMs);
  let rejectOnAbort!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    rejectOnAbort = () => reject(controller.signal.reason);
    controller.signal.addEventListener('abort', rejectOnAbort, { once: true });
  });
  try {
    // Attach settlement handlers before starting work. A client's retry sleep
    // may ignore abort, but cannot keep the UI pending or reject unhandled later.
    const result = await Promise.race([
      cancelled,
      Promise.resolve().then(() => {
        controller.signal.throwIfAborted();
        return request(controller.signal);
      }),
    ]);
    controller.signal.throwIfAborted();
    return result;
  } finally {
    clearTimeout(timer);
    owner.removeEventListener('abort', abort);
    controller.signal.removeEventListener('abort', rejectOnAbort);
  }
}
