import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { SheetFileJob, SheetFileReply, SheetFileResult } from './sheetFile.worker';

/** Queue for the Report Studio file worker (F-407 C1c, C2, C3: workbooks, documents and decks): one worker at a time, a bounded FIFO, a time budget per job, no worker
 * kept at idle, and the job's bytes transferred rather than copied twice. The same pattern as the dataset worker. */

type Result = SheetFileResult;
type Job = { job: SheetFileJob; signal?: AbortSignal; resolve(value: Result): void; reject(error: unknown): void };

const QUEUE_MAX = 4, BUDGET_MS = 120_000;
const queue: Job[] = [];
let active: { entry: Job; abort: () => void } | null = null;
const failure = (message: string, statusCode = 500) => Object.assign(new Error(message), { statusCode });

function workerFile(): { file: string | URL; execArgv: string[] } {
  const entry = process.argv[1] || '';
  if (/\.cjs$/.test(entry)) {
    const directory = path.dirname(entry);
    return { file: path.join(directory, 'sheetFile.worker.cjs'), execArgv: process.env.GODS_EYE_NODE_MODULES_DIR ? ['--require', path.join(directory, 'workerBoot.cjs')] : [] };
  }
  return { file: new URL('./sheetFile.worker.ts', import.meta.url), execArgv: ['--import', 'tsx'] };
}

export function runSheetFileWorker(job: SheetFileJob, signal?: AbortSignal): Promise<Result> {
  signal?.throwIfAborted();
  if (queue.length >= QUEUE_MAX) return Promise.reject(failure('Other files are being opened or saved. Try again in a moment.', 503));
  return new Promise<Result>((resolve, reject) => {
    const entry: Job = { job, signal, resolve, reject };
    queue.push(entry);
    signal?.addEventListener('abort', () => {
      const index = queue.indexOf(entry);
      if (index >= 0) { queue.splice(index, 1); reject(signal.reason); }
      else if (active?.entry === entry) active.abort();
    }, { once: true });
    pump();
  });
}

function pump() {
  if (active) return;
  const entry = queue.shift();
  if (!entry) return;
  const { file, execArgv } = workerFile();
  let worker: Worker;
  try { worker = new Worker(file, { execArgv, resourceLimits: { maxOldGenerationSizeMb: entry.job.operation==='save-graph'?256:2048, maxYoungGenerationSizeMb: 16 } }); }
  catch (error) { entry.reject(error); setImmediate(pump); return; }
  let settled = false;
  const finish = (result?: Result, error?: unknown) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    active = null;
    void worker.terminate().finally(() => { if (error) entry.reject(error); else entry.resolve(result!); setImmediate(pump); });
  };
  const timer = setTimeout(() => finish(undefined, failure('The file took longer than 2 minutes and was stopped. Nothing was changed.', 504)), BUDGET_MS);
  active = { entry, abort: () => finish(undefined, entry.signal?.reason ?? failure('Stopped.', 499)) };
  worker.once('message', (message: SheetFileReply) => finish('body' in message ? message : undefined, 'error' in message ? failure(message.error, message.statusCode) : undefined));
  worker.once('error', error => finish(undefined, failure(/heap|memory/i.test(error.message) ? 'The file is too large to open in this app.' : error.message, /heap|memory/i.test(error.message) ? 413 : 500)));
  worker.once('exit', code => finish(undefined, failure(`The file reader stopped (${code}).`)));
  // A copy in its own memory: a Buffer from the request may share Node's pool, which cannot be transferred.
  const bytes = new Uint8Array(entry.job.bytes), moved = [bytes.buffer as ArrayBuffer];
  if (entry.job.operation !== 'patch-original') { worker.postMessage({ ...entry.job, bytes }, moved); return; }
  const original = new Uint8Array(entry.job.original);
  worker.postMessage({ ...entry.job, bytes, original }, [...moved, original.buffer as ArrayBuffer]);
}

export function sheetFileWorkerStats() { return { queued: queue.length, active: Boolean(active) }; }
