/** Coalesced public reads are owned by their waiting HTTP clients. Retiring one
 * client cannot cancel another; retiring the last stops transport and body reads. */
export function createOwnedReadCache<T>(options: {
  ttlMs: number;
  maxEntries: number;
  maxInflight: number;
  isFresh?: (value: T, at: number, now: number) => boolean;
}) {
  const cache = new Map<string, { at: number; value: T }>();
  const inflight = new Map<
    string,
    { controller: AbortController; promise: Promise<T>; waiters: number }
  >();
  return {
    clear() {
      cache.clear();
      for (const job of inflight.values()) job.controller.abort();
      inflight.clear();
    },
    invalidate(key: string) {
      cache.delete(key);
    },
    async read(
      key: string,
      signal: AbortSignal,
      load: (signal: AbortSignal) => Promise<T>,
      cacheable: (value: T) => boolean = () => true,
    ): Promise<T> {
      signal.throwIfAborted();
      const hit = cache.get(key);
      const now = Date.now();
      if (hit && now >= hit.at && now - hit.at < options.ttlMs &&
          (!options.isFresh || options.isFresh(hit.value, hit.at, now))) return hit.value;
      let job = inflight.get(key);
      if (job?.controller.signal.aborted) {
        inflight.delete(key);
        job = undefined;
      }
      if (!job) {
        if (inflight.size >= options.maxInflight)
          throw Object.assign(Error("Public data reads are busy. Retry shortly."), { statusCode: 503 });
        const controller = new AbortController();
        const created: {
          controller: AbortController;
          waiters: number;
          promise: Promise<T>;
        } = { controller, waiters: 0, promise: Promise.resolve(null as T) };
        created.promise = Promise.resolve()
          .then(() => load(controller.signal))
          .then((value) => {
            controller.signal.throwIfAborted();
            if (cacheable(value)) {
              if (cache.size >= options.maxEntries)
                cache.delete(cache.keys().next().value!);
              cache.set(key, { at: Date.now(), value });
            }
            return value;
          })
          .finally(() => {
            if (inflight.get(key) === created) inflight.delete(key);
          });
        inflight.set(key, created);
        job = created;
      }
      const active = job;
      active.waiters++;
      return new Promise<T>((resolve, reject) => {
        let done = false;
        const release = () => {
          if (done) return;
          done = true;
          signal.removeEventListener("abort", abort);
          active.waiters--;
          if (!active.waiters && inflight.get(key) === active)
            active.controller.abort();
        };
        const abort = () => {
          release();
          reject(
            signal.reason || new DOMException("Request stopped", "AbortError"),
          );
        };
        signal.addEventListener("abort", abort, { once: true });
        active.promise.then(
          (value) => {
            if (!done) {
              release();
              resolve(value);
            }
          },
          (error) => {
            if (!done) {
              release();
              reject(error);
            }
          },
        );
        if (signal.aborted) abort();
      });
    },
  };
}
