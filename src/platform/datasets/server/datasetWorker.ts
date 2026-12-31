import path from 'node:path';
import type { Worker } from 'node:worker_threads';
import { startDatabaseWorker, stopDatabaseWorker } from '../../process/server/databaseWorker';
import type { DatasetPreview } from '../shared/datasetContract';
import type { IngestPlan } from './datasetPlan';
import type { DatasetWorkerJob } from './datasetIngest.worker';

/** Queue for the live dataset worker: one CPU worker at a time, a bounded FIFO, a time budget per job and no worker
 * kept at idle. A job's file bytes are copied once and transferred, never cloned twice. */

export type WorkerIngestPlan = Omit<IngestPlan, 'open'> & { openCount: number; packed: Uint8Array };
type Result = DatasetPreview | WorkerIngestPlan;
type Job = { job: DatasetWorkerJob; signal?: AbortSignal; resolve(value: Result): void; reject(error: unknown): void };

const QUEUE_MAX = 6, BUDGET_MS = 180_000;
const queue: Job[] = [];
let active: { entry: Job; worker: Worker; timer: ReturnType<typeof setTimeout>; abort: () => void } | null = null;

const failure = (message: string, statusCode = 500) => Object.assign(new Error(message), { statusCode });

function workerFile(): { file: string | URL; execArgv: string[] } {
  const entry = process.argv[1] || '';
  if (/\.cjs$/.test(entry)) {
    const directory = path.dirname(entry);
    return { file: path.join(directory, 'datasetIngest.worker.cjs'), execArgv: process.env.GODS_EYE_NODE_MODULES_DIR ? ['--require', path.join(directory, 'workerBoot.cjs')] : [] };
  }
  return { file: new URL('./datasetIngest.worker.ts', import.meta.url), execArgv: ['--import', 'tsx'] };
}

export function runDatasetWorker(job: Extract<DatasetWorkerJob, { operation: 'preview' }>, signal?: AbortSignal): Promise<DatasetPreview>;
export function runDatasetWorker(job: Extract<DatasetWorkerJob, { operation: 'ingest' }>, signal?: AbortSignal): Promise<WorkerIngestPlan>;
export function runDatasetWorker(job: DatasetWorkerJob, signal?: AbortSignal): Promise<Result> {
  signal?.throwIfAborted();
  if (queue.length >= QUEUE_MAX) return Promise.reject(failure('The dataset reader is busy with other files. Try again in a moment.', 503));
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
  try {
    worker = startDatabaseWorker(file, { execArgv, resourceLimits: { maxOldGenerationSizeMb: 1536, maxYoungGenerationSizeMb: 16 } });
  } catch (error) { entry.reject(error); setImmediate(pump); return; }
  let settled = false;
  const finish = (result?: Result, error?: unknown) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    active = null;
    void stopDatabaseWorker(worker).finally(() => { if (error) entry.reject(error); else entry.resolve(result!); setImmediate(pump); });
  };
  const timer = setTimeout(() => finish(undefined, failure('Reading the file took longer than 3 minutes and was stopped. The file is kept; try a smaller file or fewer rows.', 504)), BUDGET_MS);
  active = { entry, worker, timer, abort: () => finish(undefined, entry.signal?.reason ?? failure('Stopped.', 499)) };
  worker.once('message', (message: { result?: Result; error?: string; statusCode?: number }) => finish(message.result, message.error ? failure(message.error, message.statusCode ?? 422) : undefined));
  worker.once('error', error => finish(undefined, error));
  worker.once('exit', code => finish(undefined, failure(`The dataset reader stopped (${code}).`)));
  // A real copy: slice() of a small Buffer is a view of Node's shared pool, which cannot be handed to a worker.
  const bytes = new Uint8Array(entry.job.bytes);
  try { worker.postMessage({ ...entry.job, bytes }, [bytes.buffer as ArrayBuffer]); } catch (error) { finish(undefined, error); }
}

export function datasetWorkerStats() { return { queued: queue.length, active: Boolean(active) }; }
