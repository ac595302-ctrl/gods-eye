type SharedRequest<T> = {
  controller: AbortController;
  promise: Promise<T>;
  consumers: number;
  settled: boolean;
};

/** In-flight ownership only; completed-value retention belongs to each cache. */
export class SharedNewsRequests {
  private readonly requests = new Map<string, SharedRequest<unknown>>();

  async run<T>(key: string, load: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
    let request = this.requests.get(key) as SharedRequest<T> | undefined;
    if (!request || request.controller.signal.aborted) {
      const controller = new AbortController();
      const owned: SharedRequest<T> = {
        controller,
        consumers: 0,
        settled: false,
        promise: Promise.resolve().then(() => {
          controller.signal.throwIfAborted();
          return load(controller.signal);
        }).then(value => {
          controller.signal.throwIfAborted();
          return value;
        }).finally(() => {
          owned.settled = true;
          if (this.requests.get(key) === owned) this.requests.delete(key);
        }),
      };
      this.requests.set(key, owned);
      request = owned;
    }
    const owned = request;
    owned.consumers += 1;
    return new Promise<T>((resolve, reject) => {
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        signal?.removeEventListener('abort', onAbort);
        owned.consumers -= 1;
        if (!owned.consumers && !owned.settled) {
          // Detach before abort dispatch, so synchronous re-entry starts fresh.
          if (this.requests.get(key) === owned) this.requests.delete(key);
          owned.controller.abort(new DOMException('All news consumers disconnected.', 'AbortError'));
        }
      };
      const onAbort = () => {
        release();
        reject(signal?.reason);
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      owned.promise.then(value => {
        release();
        resolve(value);
      }, error => {
        release();
        reject(error);
      });
    });
  }
}
