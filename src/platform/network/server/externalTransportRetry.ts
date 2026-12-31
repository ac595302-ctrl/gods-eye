const TRANSIENT_STATUS = new Set([408, 429, 502, 503, 504]);
const TRANSIENT_CODE = new Set([
  'EAI_AGAIN', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_SOCKET',
]);

export function isReadOnlyExternalRequest(init: RequestInit) {
  const method = (init.method ?? 'GET').toUpperCase();
  return (method === 'GET' || method === 'HEAD') && init.body == null;
}

export function isTransientExternalStatus(status: number) { return TRANSIENT_STATUS.has(status); }

/** Never infer a retry from generic TypeError/fetch failed: that can conceal SSRF or TLS rejection. */
export function isTransientExternalError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const value = current as { code?: string; cause?: unknown };
    if (value.code && TRANSIENT_CODE.has(value.code)) return true;
    current = value.cause;
  }
  return false;
}

export function externalRetryDelay(retryAfter: string | null, attempt: number, random = Math.random, now = Date.now()) {
  if (retryAfter !== null) {
    const value = retryAfter.trim();
    if (/^\d+$/.test(value)) return Number(value) * 1000;
    // Date.parse also accepts numeric/negative strings that are not HTTP dates.
    const date = /[a-z]{3}/i.test(value) ? Date.parse(value) : NaN;
    if (Number.isFinite(date)) return Math.max(0, date - now);
  }
  const cap = Math.min(1000, 100 * 2 ** Math.max(0, attempt - 1));
  return Math.floor(cap / 2 + Math.max(0, Math.min(1, random())) * cap / 2);
}

export function waitForExternalRetry(delayMs: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const cleanup = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); };
    const abort = () => { cleanup(); reject(signal.reason); };
    const timer = setTimeout(() => { cleanup(); resolve(); }, delayMs);
    signal.addEventListener('abort', abort, { once: true });
  });
}
