/** Read-only recovery. The shared owner supplies ONE deadline for all attempts/body reads. */
export class ResearchReadError extends Error {
  constructor(message: string, readonly status?: number, readonly retryAfterMs?: number,
    readonly code?: string, readonly requestId?: string) { super(message); this.name = 'ResearchReadError'; }
}
export function retryAfterMs(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.max(0, ms) : undefined;
}
export function waitForConsumer<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const abort = () => { signal.removeEventListener('abort', abort); reject(signal.reason); };
    signal.addEventListener('abort', abort, { once: true });
    work.then(value => { signal.removeEventListener('abort', abort); resolve(value); },
      error => { signal.removeEventListener('abort', abort); reject(error); });
  });
}
export function isTransientReadError(error: unknown): boolean {
  return error instanceof TypeError || error instanceof ResearchReadError
    && (error.status !== undefined && [408, 429, 502, 503, 504].includes(error.status));
}
export async function retryResearchRead<T>(read: () => Promise<T>, signal: AbortSignal,
  options: { now?: () => number; random?: () => number; budgetMs?: number } = {}): Promise<T> {
  const now = options.now || Date.now;
  const deadline = now() + (options.budgetMs ?? 20_000);
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try { return await waitForConsumer(read(), signal); }
    catch (error) {
      if (signal.aborted || attempt >= 2 || !isTransientReadError(error)) throw error;
      const delay = Math.max(error instanceof ResearchReadError ? error.retryAfterMs || 0 : 0,
        (250 * 2 ** attempt) * (0.5 + (options.random || Math.random)()));
      // Never retry earlier than Retry-After or create a timer beyond the aggregate budget.
      if (now() + delay >= deadline) throw error;
      await new Promise<void>((resolve, reject) => {
        const abort = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); reject(signal.reason); };
        const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, delay);
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
      });
    }
  }
}
