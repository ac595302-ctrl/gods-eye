/** Cooperative scheduling: foreground reads and interactions get first dibs.
 * Background data delivery pauses between batches; it is never disabled or lost. */
export class ForegroundWorkGate {
  private busy = false;
  private hidden = false;
  private quietUntil = 0;
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private quietMs = 900) {}
  update(busy: boolean, hidden: boolean) { this.busy = busy; this.hidden = hidden; }
  interact() { this.quietUntil = performance.now() + this.quietMs; }
  async wait(signal: AbortSignal) {
    while (this.busy || this.hidden || performance.now() < this.quietUntil) {
      if (signal.aborted) throw new DOMException('Background work cancelled', 'AbortError');
      await new Promise<void>((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(new DOMException('Background work cancelled', 'AbortError')); };
        const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, 100);
        signal.addEventListener('abort', abort, { once: true });
      });
    }
    if (signal.aborted) throw new DOMException('Background work cancelled', 'AbortError');
  }
  async run<T>(signal: AbortSignal, job: () => Promise<T>): Promise<T> {
    const previous = this.tail;
    let release!: () => void; this.tail = new Promise<void>(resolve => { release = resolve; });
    try { await previous.catch(() => undefined); await this.wait(signal); return await job(); }
    finally { release(); }
  }
}
