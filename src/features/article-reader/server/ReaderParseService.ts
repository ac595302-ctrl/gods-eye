import path from 'node:path';
import { Worker, type ResourceLimits } from 'node:worker_threads';
import type { extractReadableArticle } from './parse/readability';

type Article = ReturnType<typeof extractReadableArticle>;
type Job = { html: string; url: string; signal?: AbortSignal; resolve(value: Article): void; reject(error: unknown): void; cleanup(): void };

/** The parser's room: a page of 5 MB reads with it, and the largest page the app fetches has 1.5 MB (22 Dec 2026). */
const PARSER_LIMITS = { maxOldGenerationSizeMb: 512, maxYoungGenerationSizeMb: 16 };
/** A page that needs more ends the parser, not the server; the reader of that page gets this answer. */
const tooLarge = (error: unknown) => (error as { code?: string } | undefined)?.code === 'ERR_WORKER_OUT_OF_MEMORY'
  ? Object.assign(new Error('This page is too large to read.'), { statusCode: 422 }) : error;

/** One lazy CPU worker; cancellation retires a running native/DOM parse before accepting more. It ends after 30 s without a page. */
export class ReaderParseService {
  private worker: Worker | null = null;
  private active: Job | null = null;
  private queue: Job[] = [];
  private idle: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private queuedBytes = 0;
  private retiring = false;
  constructor(private readonly limits: ResourceLimits = PARSER_LIMITS) {}

  parse(html: string, url: string, signal?: AbortSignal): Promise<Article> {
    if (this.stopped) return Promise.reject(new Error('Reader parser is shutting down.'));
    if (signal?.aborted) return Promise.reject(signal.reason);
    const bytes = Buffer.byteLength(html, 'utf8');
    if (this.queue.length >= 16 || this.queuedBytes + bytes > 32 * 1024 * 1024) return Promise.reject(new Error('Reader parser is busy; retry this read.'));
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout>;
      const abort = () => {
        const index = this.queue.indexOf(job);
        if (index >= 0) { this.queue.splice(index, 1); this.queuedBytes -= bytes; job.cleanup(); reject(signal?.reason || new Error('Reader parsing timed out.')); }
        else if (this.active === job) this.finish(undefined, signal?.reason || new Error('Reader parsing timed out.'), true);
      };
      const job: Job = { html, url, signal, resolve, reject, cleanup: () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); } };
      // Nested abort/timer closures may keep this invocation's lexical context.
      // Only the queued job needs the source; do not retain a second reference.
      html = '';
      timer = setTimeout(abort, 30_000);
      signal?.addEventListener('abort', abort, { once: true });
      this.queue.push(job); this.queuedBytes += bytes;
      this.pump();
    });
  }

  private pump() {
    if (this.active || this.stopped || this.retiring) return;
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    const job = this.queue.shift();
    if (!job) {
      if (this.worker) { this.worker.unref(); this.idle = setTimeout(() => this.retire(), 30_000); this.idle.unref?.(); }
      return;
    }
    this.queuedBytes -= Buffer.byteLength(job.html, 'utf8');
    this.active = job;
    if (!this.worker) {
      const compiled = /\.cjs$/.test(process.argv[1] || '');
      const entry = compiled ? path.join(path.dirname(process.argv[1]), 'readerParse.worker.cjs') : new URL('./parse/readerParse.worker.ts', import.meta.url);
      try {
        const desktopBootstrap = compiled && process.env.GODS_EYE_NODE_MODULES_DIR
          ? { execArgv: ['--require', path.join(path.dirname(process.argv[1]), 'workerBoot.cjs')] } : {};
        const worker = new Worker(entry, { resourceLimits: this.limits, ...(compiled ? desktopBootstrap : { execArgv: ['--import', 'tsx'] }) });
        this.worker = worker;
        worker.on('message', message => { if (this.worker === worker) this.finish(message.result, message.error ? new Error(message.error) : undefined); });
        worker.on('error', error => { if (this.worker === worker) this.finish(undefined, tooLarge(error), true); });
        worker.on('exit', () => { if (this.worker === worker) this.finish(undefined, new Error('Reader worker exited.'), true); });
      } catch (error) { this.finish(undefined, error, true); return; }
    }
    try {
      this.worker!.ref();
      this.worker!.postMessage({ html: job.html, url: job.url });
      // postMessage has synchronously cloned the input into the worker. Keeping
      // it on the active job duplicates source retention for the entire parse.
      job.html = '';
    }
    catch (error) { this.finish(undefined, error, true); }
  }

  private finish(result?: Article, error?: unknown, retire = false) {
    const job = this.active; this.active = null;
    if (retire) this.retire();
    if (job) job.html = '';
    job?.cleanup();
    if (error) job?.reject(error); else if (job) job.resolve(result ?? null);
    this.pump();
  }
  private retire() {
    const worker = this.worker; this.worker = null;
    if (this.idle) clearTimeout(this.idle); this.idle = null;
    if (worker) {
      this.retiring = true;
      void worker.terminate().finally(() => { this.retiring = false; this.pump(); });
    }
  }
  close() {
    this.stopped = true;
    const jobs = [...this.queue, ...(this.active ? [this.active] : [])];
    this.queue = []; this.active = null; this.queuedBytes = 0;
    for (const job of jobs) { job.cleanup(); job.reject(new Error('Reader parser is shutting down.')); }
    this.retire();
  }
  stats() { return { queued: this.queue.length, queuedBytes: this.queuedBytes, retainedActiveInputBytes: Buffer.byteLength(this.active?.html || '', 'utf8'), active: !!this.active, worker: !!this.worker }; }
}
export const readerParseService = new ReaderParseService();
