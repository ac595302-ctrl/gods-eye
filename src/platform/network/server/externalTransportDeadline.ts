export type ExternalTransportStage = 'queue' | 'dns' | 'connect' | 'headers' | 'redirect' | 'retry';

/** Deliberately contains no URL, hostname, credentials, or underlying error text. */
export type ExternalTransportDiagnostic = {
  stage: ExternalTransportStage;
  attempt: number;
  elapsedMs: number;
  outcome: 'start' | 'complete' | 'failed' | 'retry';
  status?: number;
};

export class ExternalTransportTimeoutError extends Error {
  readonly code = 'EXTERNAL_TIMEOUT';
  constructor(readonly stage: ExternalTransportStage) {
    super(`External request timed out (${stage})`);
    this.name = 'ExternalTransportTimeoutError';
  }
}

/** One budget; uncancellable producers are observed and their late results ignored. */
export function createExternalTransportDeadline(timeoutMs: number, signals: (AbortSignal | null | undefined)[] = []) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647) {
    throw new RangeError('Invalid external request deadline');
  }
  const controller = new AbortController();
  const started = performance.now();
  let stage: ExternalTransportStage = 'dns';
  const listeners: Array<() => void> = [];
  const timer = setTimeout(() => controller.abort(new ExternalTransportTimeoutError(stage)), timeoutMs);
  for (const signal of signals) {
    if (!signal) continue;
    const abort = () => controller.abort(signal.reason);
    if (signal.aborted) abort();
    else {
      signal.addEventListener('abort', abort, { once: true });
      listeners.push(() => signal.removeEventListener('abort', abort));
    }
  }
  const throwIfAborted = () => {
    // Also check wall time when synchronous work has delayed timer delivery.
    if (!controller.signal.aborted && performance.now() - started >= timeoutMs) {
      controller.abort(new ExternalTransportTimeoutError(stage));
    }
    controller.signal.throwIfAborted();
  };
  return {
    signal: controller.signal,
    elapsedMs: () => performance.now() - started,
    remainingMs: () => Math.max(0, timeoutMs - (performance.now() - started)),
    throwIfAborted,
    setStage(value: ExternalTransportStage) { stage = value; },
    cancel(reason: unknown) { controller.abort(reason); },
    async run<T>(produce: () => Promise<T>, onLateValue?: (value: T) => void): Promise<T> {
      throwIfAborted();
      return new Promise<T>((resolve, reject) => {
        let settled = false;
        const finish = (action: () => void) => {
          if (settled) return;
          settled = true;
          controller.signal.removeEventListener('abort', abort);
          action();
        };
        const abort = () => finish(() => reject(controller.signal.reason));
        controller.signal.addEventListener('abort', abort, { once: true });
        Promise.resolve().then(() => { throwIfAborted(); return produce(); }).then(
          value => {
            if (settled) { onLateValue?.(value); return; }
            try { throwIfAborted(); } catch (error) {
              onLateValue?.(value);
              finish(() => reject(error));
              return;
            }
            finish(() => resolve(value));
          },
          error => finish(() => reject(error)),
        );
      });
    },
    dispose() {
      clearTimeout(timer);
      listeners.forEach(remove => remove());
    },
  };
}

export type ExternalTransportDeadline = ReturnType<typeof createExternalTransportDeadline>;
