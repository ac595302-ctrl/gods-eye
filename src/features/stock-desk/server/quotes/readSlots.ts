/** FIFO capacity shared by readers of one resource. A cancelled waiter releases
 * its place immediately and an acquired slot always passes to the oldest waiter. */
export class ReadSlots {
  private active = 0;
  private readonly queue = new Set<() => void>();
  constructor(private readonly limit: number, private readonly maxWaiting = 64) {}

  async acquire(signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (this.active < this.limit) { this.active++; return; }
    if (this.queue.size >= this.maxWaiting)
      throw Object.assign(Error('Market data is busy. Retry shortly.'), { statusCode: 503 });
    await new Promise<void>((resolve, reject) => {
      const ready = () => {
        signal?.removeEventListener('abort', cancel);
        resolve();
      };
      const cancel = () => {
        this.queue.delete(ready);
        reject(signal?.reason);
      };
      this.queue.add(ready);
      signal?.addEventListener('abort', cancel, { once: true });
    });
  }

  release() {
    const ready = this.queue.values().next().value;
    if (ready) { this.queue.delete(ready); ready(); }
    else this.active--;
  }
}
