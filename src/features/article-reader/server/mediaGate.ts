export function createReaderMediaGate(limit = 2) {
  let active = 0;
  const pending: Array<{ signal: AbortSignal; resolve(value: () => void): void; reject(error: Error): void; abort(): void }> = [];
  const enter = (): (() => void) => {
    active++; let released = false;
    return () => {
      if (released) return; released = true; active--;
      while (pending.length && active < limit) {
        const next = pending.shift()!; next.signal.removeEventListener('abort', next.abort);
        if (!next.signal.aborted) next.resolve(enter());
      }
    };
  };
  return {
    acquire(signal: AbortSignal): Promise<() => void> {
      if (signal.aborted) return Promise.reject(new DOMException('Media cancelled', 'AbortError'));
      if (active < limit) return Promise.resolve(enter());
      if (pending.length >= 128) return Promise.reject(new Error('Reader media queue is busy'));
      return new Promise((resolve, reject) => {
        const item = { signal, resolve, reject, abort() { const index = pending.indexOf(item); if (index >= 0) pending.splice(index, 1); reject(new DOMException('Media cancelled', 'AbortError')); } };
        pending.push(item); signal.addEventListener('abort', item.abort, { once: true });
      });
    },
  };
}
