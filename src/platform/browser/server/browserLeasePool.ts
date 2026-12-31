export interface LeasedBrowser {
  isConnected(): boolean;
  close(): Promise<void>;
  on(event: 'disconnected', listener: () => void): unknown;
}

/** A single lazy browser owner. Leases cover launch, context work and context teardown. */
export class BrowserLeasePool<T extends LeasedBrowser> {
  private browser: T | null = null;
  private launch: Promise<T> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active = 0;
  private closing = false;
  private queue: Array<{ grant(): void; fail(error: unknown): void }> = [];
  constructor(private readonly create: () => Promise<T>, private readonly idleMs = 60_000, private readonly maxActive = 2) {}

  async acquire(signal?: AbortSignal): Promise<{ browser: T; release(): void }> {
    if (this.closing) throw new Error('Secure browser is shutting down.');
    signal?.throwIfAborted();
    await this.slot(signal);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    try {
      if (this.closing) throw new Error('Secure browser is shutting down.');
      signal?.throwIfAborted();
      if (!this.browser?.isConnected()) {
        if (!this.launch) {
          this.launch = this.create().then(async browser => {
            if (this.closing) { await browser.close(); throw new Error('Secure browser is shutting down.'); }
            this.browser = browser;
            browser.on('disconnected', () => { if (this.browser === browser) this.browser = null; });
            return browser;
          }).finally(() => { this.launch = null; this.scheduleIdle(); });
        }
        await this.waitForLaunch(this.launch, signal);
      }
      const browser = this.browser;
      signal?.throwIfAborted();
      if (!browser?.isConnected()) throw new Error('Secure browser disconnected during startup.');
      let released = false;
      return { browser, release: () => { if (!released) { released = true; this.release(); } } };
    } catch (error) { this.release(); throw error; }
  }

  private slot(signal?: AbortSignal): Promise<void> {
    if (this.active < this.maxActive) { this.active++; return Promise.resolve(); }
    if (this.queue.length >= 32) return Promise.reject(new Error('Secure browser queue is busy; retry this read.'));
    return new Promise((resolve, reject) => {
      const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); };
      const item = {
        grant: () => { cleanup(); this.active++; resolve(); },
        fail: (error: unknown) => { const index = this.queue.indexOf(item); if (index >= 0) this.queue.splice(index, 1); cleanup(); reject(error); },
      };
      const abort = () => item.fail(signal?.reason || new DOMException('Browser read cancelled.', 'AbortError'));
      const timer = setTimeout(() => item.fail(new Error('Secure browser queue timed out; retry this read.')), 25_000);
      timer.unref?.();
      this.queue.push(item);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
    });
  }

  private release() {
    this.active = Math.max(0, this.active - 1);
    if (!this.closing && this.queue.length) { this.queue.shift()!.grant(); return; }
    this.scheduleIdle();
  }

  private waitForLaunch(work: Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!signal) return work;
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const abort = () => { signal.removeEventListener('abort', abort); reject(signal.reason); };
      signal.addEventListener('abort', abort, { once: true });
      work.then(browser => { signal.removeEventListener('abort', abort); resolve(browser); },
        error => { signal.removeEventListener('abort', abort); reject(error); });
      if (signal.aborted) abort();
    });
  }

  private scheduleIdle() {
    if (this.active || this.closing || !this.browser) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.active || !this.browser) return;
      const browser = this.browser;
      this.browser = null;
      void browser.close().catch(() => undefined);
    }, this.idleMs);
    this.timer.unref?.();
  }

  async close() {
    this.closing = true;
    for (const queued of [...this.queue]) queued.fail(new Error('Secure browser is shutting down.'));
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    try { await this.launch; } catch { /* failed startup owns its own cleanup */ }
    const browser = this.browser;
    this.browser = null;
    await browser?.close().catch(() => undefined);
  }
  stats() { return { active: this.active, queued: this.queue.length, connected: !!this.browser?.isConnected(), launching: !!this.launch }; }
}
