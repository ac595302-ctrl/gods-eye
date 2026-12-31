export type ExternalTransportPriority = 'foreground' | 'background';
type Entry = {
  host: string;
  priority: ExternalTransportPriority;
  signal?: AbortSignal;
  abort: () => void;
  resolve: (release: () => void) => void;
  reject: (reason: unknown) => void;
};

export class ExternalTransportQueueFullError extends Error {
  readonly code = 'EXTERNAL_QUEUE_FULL';
  constructor() { super('External transport queue is full'); }
}

/** Bounded admission; FIFO within each host/priority, round-robin across hosts. */
export class ExternalTransportScheduler {
  private readonly queues = new Map<string, Entry[]>();
  private readonly activeByHost = new Map<string, number>();
  private active = 0;
  private queued = 0;
  private foregroundStreak = 0;

  // A publisher may use one quarter of the shared establishment budget. This
  // is queueing, not source filtering: every admitted source remains eligible.
  constructor(private readonly limits = { concurrency: 24, perHost: 6, maxQueued: 4096, foregroundBurst: 3 }) {
    for (const limit of Object.values(limits)) {
      if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('Invalid external transport scheduler limit');
    }
    this.limits = { ...limits };
  }

  snapshot() { return { active: this.active, queued: this.queued, hosts: this.queues.size, activeHosts: this.activeByHost.size }; }

  acquire(host: string, priority: ExternalTransportPriority = 'foreground', signal?: AbortSignal): Promise<() => void> {
    signal?.throwIfAborted();
    if (this.queued >= this.limits.maxQueued) return Promise.reject(new ExternalTransportQueueFullError());
    return new Promise((resolve, reject) => {
      const entry: Entry = { host, priority, signal, resolve, reject, abort: () => {
        const queue = this.queues.get(host);
        const index = queue?.indexOf(entry) ?? -1;
        if (index < 0) return;
        queue!.splice(index, 1);
        if (!queue!.length) this.queues.delete(host);
        this.queued--;
        signal?.removeEventListener('abort', entry.abort);
        reject(signal?.reason);
        this.drain();
      } };
      const queue = this.queues.get(host) ?? [];
      queue.push(entry);
      this.queues.set(host, queue);
      this.queued++;
      signal?.addEventListener('abort', entry.abort, { once: true });
      this.drain();
    });
  }

  private take(priority: ExternalTransportPriority) {
    for (const [host, queue] of this.queues) {
      if ((this.activeByHost.get(host) ?? 0) >= this.limits.perHost) continue;
      const index = queue.findIndex(entry => entry.priority === priority);
      if (index < 0) continue;
      const [entry] = queue.splice(index, 1);
      // Move served hosts to the back, so a busy publisher cannot monopolize admission.
      this.queues.delete(host);
      if (queue.length) this.queues.set(host, queue);
      this.queued--;
      entry.signal?.removeEventListener('abort', entry.abort);
      return entry;
    }
  }

  private drain() {
    while (this.active < this.limits.concurrency) {
      const backgroundDue = this.foregroundStreak >= this.limits.foregroundBurst;
      const entry = this.take(backgroundDue ? 'background' : 'foreground')
        ?? this.take(backgroundDue ? 'foreground' : 'background');
      if (!entry) return;
      this.foregroundStreak = entry.priority === 'background' ? 0 : Math.min(this.limits.foregroundBurst, this.foregroundStreak + 1);
      this.active++;
      this.activeByHost.set(entry.host, (this.activeByHost.get(entry.host) ?? 0) + 1);
      let released = false;
      entry.resolve(() => {
        if (released) return;
        released = true;
        this.active--;
        const count = this.activeByHost.get(entry.host)! - 1;
        if (count) this.activeByHost.set(entry.host, count);
        else this.activeByHost.delete(entry.host);
        this.drain();
      });
    }
  }
}

/** Shared by all default safeExternalFetch consumers; does not change their local worker limits. */
export const externalTransportScheduler = new ExternalTransportScheduler();
