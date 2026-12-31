export const MAX_SEMANTIC_EMBEDDING_CONCURRENCY = 2;
export const MAX_SEMANTIC_EMBEDDING_RETAINED_JOBS = 48;
export const MAX_SEMANTIC_EMBEDDING_RETAINED_UTF8_BYTES = 4 * 1024 * 1024;
export const MAX_SEMANTIC_EMBEDDING_JOB_UTF8_BYTES = 512 * 1024;
export const MAX_SEMANTIC_EMBEDDING_CHUNKS = 48;
export const MAX_SEMANTIC_EMBEDDING_CHUNK_UTF8_BYTES = 24 * 1024;
export const MAX_SEMANTIC_EMBEDDING_PROVIDER_PAYLOAD_UTF8_BYTES = 640 * 1024;
export const SEMANTIC_EMBEDDING_DEADLINE_MS = 20_000;

const utf8Encoder = new TextEncoder();

export type SemanticEmbeddingRejectionReason =
  | 'empty'
  | 'chunk-count'
  | 'chunk-bytes'
  | 'job-bytes'
  | 'queue-items'
  | 'queue-bytes'
  | 'provider-payload-bytes';

export type SemanticEmbeddingOutcome<T> = {
  key: string;
  generation: number;
  status: 'completed' | 'failed' | 'cancelled' | 'superseded' | 'rejected';
  data?: T;
  reason?: SemanticEmbeddingRejectionReason | 'worker-failed' | 'timeout';
};

export type SemanticEmbeddingSchedulerStats = {
  active: number;
  queued: number;
  retainedJobs: number;
  retainedUtf8Bytes: number;
  completed: number;
  failed: number;
  cancelled: number;
  superseded: number;
  rejected: number;
};

type SchedulerOptions = {
  concurrency?: number;
  maxRetainedJobs?: number;
  maxRetainedUtf8Bytes?: number;
  maxJobUtf8Bytes?: number;
  maxChunks?: number;
  maxChunkUtf8Bytes?: number;
  deadlineMs?: number;
};

type SchedulerJob<T> = {
  key: string;
  generation: number;
  chunks: string[];
  bytes: number;
  controller: AbortController;
  settled: boolean;
  resolve: (outcome: SemanticEmbeddingOutcome<T>) => void;
};

export function semanticEmbeddingUtf8Bytes(value: string) {
  return utf8Encoder.encode(value).byteLength;
}

export function inspectSemanticEmbeddingChunks(chunks: readonly string[], options: SchedulerOptions = {}) {
  const maxChunks = options.maxChunks ?? MAX_SEMANTIC_EMBEDDING_CHUNKS;
  const maxChunkBytes = options.maxChunkUtf8Bytes ?? MAX_SEMANTIC_EMBEDDING_CHUNK_UTF8_BYTES;
  const maxJobBytes = options.maxJobUtf8Bytes ?? MAX_SEMANTIC_EMBEDDING_JOB_UTF8_BYTES;
  if (!chunks.length || chunks.every((chunk) => !chunk.trim())) {
    return { accepted: false as const, bytes: 0, reason: 'empty' as const };
  }
  if (chunks.length > maxChunks) {
    return { accepted: false as const, bytes: 0, reason: 'chunk-count' as const };
  }
  let bytes = 0;
  for (const chunk of chunks) {
    const chunkBytes = semanticEmbeddingUtf8Bytes(chunk);
    if (chunkBytes > maxChunkBytes) {
      return { accepted: false as const, bytes: bytes + chunkBytes, reason: 'chunk-bytes' as const };
    }
    bytes += chunkBytes;
    if (bytes > maxJobBytes) {
      return { accepted: false as const, bytes, reason: 'job-bytes' as const };
    }
  }
  return { accepted: true as const, bytes };
}

export function inspectSemanticEmbeddingProviderPayload(contents: unknown) {
  const entries = Array.isArray(contents) ? contents : [contents].filter(Boolean);
  if (!entries.length) return { accepted: false as const, bytes: 0, reason: 'empty' as const };
  if (entries.length > MAX_SEMANTIC_EMBEDDING_CHUNKS) {
    return { accepted: false as const, bytes: 0, reason: 'chunk-count' as const };
  }
  let bytes = 0;
  for (const entry of entries) {
    let serialized: string;
    try {
      serialized = JSON.stringify(entry);
    } catch {
      return { accepted: false as const, bytes, reason: 'provider-payload-bytes' as const };
    }
    const entryBytes = semanticEmbeddingUtf8Bytes(serialized);
    if (entryBytes > MAX_SEMANTIC_EMBEDDING_CHUNK_UTF8_BYTES + 2 * 1024) {
      return { accepted: false as const, bytes: bytes + entryBytes, reason: 'chunk-bytes' as const };
    }
    bytes += entryBytes;
    if (bytes > MAX_SEMANTIC_EMBEDDING_PROVIDER_PAYLOAD_UTF8_BYTES) {
      return { accepted: false as const, bytes, reason: 'provider-payload-bytes' as const };
    }
  }
  return { accepted: true as const, bytes };
}

export class SemanticEmbeddingScheduler<T> {
  private readonly concurrency: number;
  private readonly maxRetainedJobs: number;
  private readonly maxRetainedUtf8Bytes: number;
  private readonly deadlineMs: number;
  private readonly limits: SchedulerOptions;
  private readonly worker: (chunks: readonly string[], signal: AbortSignal) => Promise<T>;
  // F-030: generations are unique across keys and kept only while a key has a queued or
  // active job, so per-key metadata stays within the job bounds.
  private readonly generations = new Map<string, number>();
  private nextGeneration = 0;
  private readonly active = new Map<string, SchedulerJob<T>>();
  private queue: SchedulerJob<T>[] = [];
  private counters = { completed: 0, failed: 0, cancelled: 0, superseded: 0, rejected: 0 };

  constructor(
    worker: (chunks: readonly string[], signal: AbortSignal) => Promise<T>,
    options: SchedulerOptions = {},
  ) {
    this.worker = worker;
    this.concurrency = Math.max(1, Math.floor(options.concurrency ?? MAX_SEMANTIC_EMBEDDING_CONCURRENCY));
    this.maxRetainedJobs = Math.max(this.concurrency, Math.floor(options.maxRetainedJobs ?? MAX_SEMANTIC_EMBEDDING_RETAINED_JOBS));
    this.maxRetainedUtf8Bytes = Math.max(1, Math.floor(options.maxRetainedUtf8Bytes ?? MAX_SEMANTIC_EMBEDDING_RETAINED_UTF8_BYTES));
    this.deadlineMs = Math.max(1, Math.floor(options.deadlineMs ?? SEMANTIC_EMBEDDING_DEADLINE_MS));
    this.limits = options;
  }

  schedule(key: string, chunks: readonly string[]): Promise<SemanticEmbeddingOutcome<T>> {
    const generation = ++this.nextGeneration;
    this.generations.set(key, generation);
    this.supersede(key);
    const inspection = inspectSemanticEmbeddingChunks(chunks, this.limits);
    if (!inspection.accepted) { this.forgetIfIdle(key); return this.rejected(key, generation, inspection.reason); }
    if (this.retainedJobCount() + 1 > this.maxRetainedJobs) { this.forgetIfIdle(key); return this.rejected(key, generation, 'queue-items'); }
    if (this.retainedBytes() + inspection.bytes > this.maxRetainedUtf8Bytes) { this.forgetIfIdle(key); return this.rejected(key, generation, 'queue-bytes'); }

    return new Promise((resolve) => {
      this.queue.push({
        key,
        generation,
        chunks: [...chunks],
        bytes: inspection.bytes,
        controller: new AbortController(),
        settled: false,
        resolve,
      });
      this.pump();
    });
  }

  cancel(key: string) {
    if (this.generations.has(key)) this.generations.set(key, ++this.nextGeneration);
    let cancelled = false;
    this.queue = this.queue.filter((job) => {
      if (job.key !== key) return true;
      cancelled = true;
      this.settle(job, { key: job.key, generation: job.generation, status: 'cancelled' });
      return false;
    });
    const active = this.active.get(key);
    if (active) {
      cancelled = true;
      active.controller.abort('cancelled');
      this.settle(active, { key: active.key, generation: active.generation, status: 'cancelled' });
    }
    this.forgetIfIdle(key);
    if (cancelled) this.pump();
    return cancelled;
  }

  getStats(): SemanticEmbeddingSchedulerStats {
    const active = this.active.size;
    const queued = this.queue.length;
    return {
      active,
      queued,
      retainedJobs: active + queued,
      retainedUtf8Bytes: this.retainedBytes(),
      ...this.counters,
    };
  }

  private forgetIfIdle(key: string) {
    if (!this.active.has(key) && !this.queue.some((job) => job.key === key)) this.generations.delete(key);
  }

  private retainedJobCount() {
    return this.active.size + this.queue.length;
  }

  private retainedBytes() {
    return [...this.active.values(), ...this.queue].reduce((total, job) => total + job.bytes, 0);
  }

  private rejected(key: string, generation: number, reason: SemanticEmbeddingRejectionReason) {
    this.counters.rejected += 1;
    return Promise.resolve({ key, generation, status: 'rejected' as const, reason });
  }

  private supersede(key: string) {
    this.queue = this.queue.filter((job) => {
      if (job.key !== key) return true;
      this.settle(job, { key: job.key, generation: job.generation, status: 'superseded' });
      return false;
    });
    const active = this.active.get(key);
    if (active) {
      active.controller.abort('superseded');
      this.settle(active, { key: active.key, generation: active.generation, status: 'superseded' });
    }
  }

  private settle(job: SchedulerJob<T>, outcome: SemanticEmbeddingOutcome<T>) {
    if (job.settled) return;
    job.settled = true;
    if (outcome.status === 'completed') this.counters.completed += 1;
    if (outcome.status === 'failed') this.counters.failed += 1;
    if (outcome.status === 'cancelled') this.counters.cancelled += 1;
    if (outcome.status === 'superseded') this.counters.superseded += 1;
    job.resolve(outcome);
  }

  private pump() {
    while (this.active.size < this.concurrency) {
      const nextIndex = this.queue.findIndex((job) => !this.active.has(job.key));
      if (nextIndex < 0) return;
      const [job] = this.queue.splice(nextIndex, 1);
      this.active.set(job.key, job);
      void this.run(job);
    }
  }

  private async run(job: SchedulerJob<T>) {
    let resolveAbort!: () => void;
    const aborted = new Promise<{ type: 'aborted' }>((resolve) => {
      resolveAbort = () => resolve({ type: 'aborted' });
      job.controller.signal.addEventListener('abort', resolveAbort, { once: true });
    });
    const worker = this.worker(job.chunks, job.controller.signal).then(
      (data) => ({ type: 'completed' as const, data }),
      () => ({ type: 'failed' as const }),
    );
    const deadline = setTimeout(() => {
      this.settle(job, { key: job.key, generation: job.generation, status: 'failed', reason: 'timeout' });
      job.controller.abort('timeout');
    }, this.deadlineMs);
    try {
      const result = await Promise.race([worker, aborted]);
      if (result.type === 'completed' && !job.settled && this.generations.get(job.key) === job.generation) {
        this.settle(job, { key: job.key, generation: job.generation, status: 'completed', data: result.data });
      } else if (result.type === 'failed' && !job.settled) {
        this.settle(job, { key: job.key, generation: job.generation, status: 'failed', reason: 'worker-failed' });
      }
    } finally {
      clearTimeout(deadline);
      job.controller.signal.removeEventListener('abort', resolveAbort);
      if (this.active.get(job.key) === job) this.active.delete(job.key);
      this.forgetIfIdle(job.key);
      this.pump();
    }
  }
}
