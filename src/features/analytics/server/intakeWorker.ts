import path from 'node:path';
import {Worker} from 'node:worker_threads';
import type {IntakeFormat,IntakeUnit} from '../contracts/intake';
export type IntakeExtraction={bytes:number;format:IntakeFormat;sourceRevision:string;headers:string[];units:IntakeUnit[];coverage:string;pageCount?:number};
type VisualPage={data:Uint8Array;mime:'image/png'};
type ProfileResult={profile:import('../contracts/sourceProfile').SourceProfile};
type OfficePreview={html:string;kind:'docx-layout'|'embedded-thumbnail'|'sheet-grid'|'slide-outline'|'slide-layout'};
type Result=IntakeExtraction|VisualPage|ProfileResult|OfficePreview;
type Job={input:unknown;bytes:number;signal:AbortSignal;started?():void;resolve(value:Result):void;reject(error:unknown):void;abort():void};
const queue:Job[]=[];let active:Job|null=null,worker:Worker|null=null,queuedBytes=0;
/** Bounded FIFO, one CPU worker, with no retained worker at idle. */
export function extractIntakeInWorker(input:{operation:'office-preview';original:unknown},signal:AbortSignal,started?:()=>void):Promise<OfficePreview>;
export function extractIntakeInWorker(input:{operation:'source-profile';headers:string[];units:IntakeUnit[];totalRows:number},signal:AbortSignal,started?:()=>void):Promise<ProfileResult>;
export function extractIntakeInWorker(input:{operation:'pdf-page-image';original:unknown;page:number},signal:AbortSignal,started?:()=>void):Promise<VisualPage>;
export function extractIntakeInWorker(input:{operation:'image-cover';original:unknown},signal:AbortSignal,started?:()=>void):Promise<VisualPage>;
export function extractIntakeInWorker(input:unknown,signal:AbortSignal,started?:()=>void):Promise<IntakeExtraction>;
export function extractIntakeInWorker(input:unknown,signal:AbortSignal,started?:()=>void):Promise<Result>{
 signal.throwIfAborted();const bytes=(input as {operation?:string})?.operation==='source-profile'?Buffer.byteLength(JSON.stringify(input)):Buffer.byteLength(String((input as {text?:string;dataBase64?:string})?.text||(input as {dataBase64?:string})?.dataBase64||(input as {original?:{dataBase64?:string}})?.original?.dataBase64||''));
 if(queue.length>=8||queuedBytes+bytes>12*1024*1024)throw Error('Local extraction queue is full. Your retained source can be retried.');
 return new Promise((resolve,reject)=>{const job:Job={input,bytes,signal,started,resolve,reject,abort:()=>{const index=queue.indexOf(job);if(index>=0){queue.splice(index,1);queuedBytes-=bytes;signal.removeEventListener('abort',job.abort);job.input=null;reject(signal.reason);}else if(active===job)finish(undefined,signal.reason||Error('Extraction cancelled.'));}};signal.addEventListener('abort',job.abort,{once:true});queue.push(job);queuedBytes+=bytes;pump();});
}
let timer: ReturnType<typeof setTimeout> | undefined;
let retiring = false;
let remaining = 0;

// A batch of consecutive, small text inputs can share the parser startup cost.
// Larger inputs, native readers and profiling jobs always get a fresh worker.
const TEXT_BATCH_SIZE = 8;
function smallText(job: Job) {
  const input = job.input;
  return job.bytes <= 64 * 1024 && input !== null && typeof input === 'object'
    && 'text' in input && typeof input.text === 'string'
    && !('dataBase64' in input) && !('operation' in input);
}

function startWorker(job: Job) {
  const compiled = /\.cjs$/.test(process.argv[1] || '');
  const directory = path.dirname(process.argv[1] || '');
  const heavy = job.input && typeof job.input === 'object' && ('dataBase64' in job.input || 'operation' in job.input);
  const owned = new Worker(compiled ? path.join(directory,'analyticsIntake.worker.cjs') : new URL('./intakeExtraction.worker.ts',import.meta.url), {
    ...(compiled ? (process.env.GODS_EYE_NODE_MODULES_DIR ? {execArgv:['--require',path.join(directory,'workerBoot.cjs')]} : {}) : {execArgv:['--import','tsx']}),
    resourceLimits: {maxOldGenerationSizeMb:heavy ? 256 : 128, maxYoungGenerationSizeMb:8, stackSizeMb:4},
  });
  remaining = smallText(job) ? TEXT_BATCH_SIZE - 1 : 0;
  owned.on('message', message => {
    if (worker === owned) finish(message.result, message.error ? Error(message.error) : undefined);
  });
  owned.once('error', error => { if (worker === owned) finish(undefined, error); });
  owned.once('exit', code => {
    if (worker === owned) finish(undefined, Error(`Local extractor stopped (${code}). Original retained.`));
  });
  return owned;
}

function pump() {
  if (active || retiring) return;
  const job = queue.shift();
  if (!job) return;
  queuedBytes -= job.bytes;
  active = job;
  try {
    job.signal.throwIfAborted();
    job.started?.();
    if (active !== job) return; // The start callback can cancel this job.
    worker ??= startWorker(job);
    timer = setTimeout(() => finish(undefined, Error('Local extraction exceeded its 30-second budget. Original retained.')), 30000);
    worker.postMessage(job.input);
    job.input = null;
  } catch (error) {
    finish(undefined, error);
  }
}

function finish(value?: Result, error?: unknown) {
  const job = active;
  if (!job) return;
  active = null;
  clearTimeout(timer);
  timer = undefined;
  job.input = null;
  job.signal.removeEventListener('abort',job.abort);
  if (value && !error && remaining > 0 && queue.length && smallText(queue[0])) {
    remaining--;
    job.resolve(value);
    pump();
    return;
  }
  // Never leave a worker waiting for a future file. Cancellation, errors and
  // the final result settle only once the worker has exited.
  const owned = worker;
  worker = null;
  remaining = 0;
  retiring = true;
  void (owned?.terminate() || Promise.resolve()).finally(() => {
    retiring = false;
    if (error) job.reject(error);
    else if (value) job.resolve(value);
    else job.reject(Error('No complete extraction returned.'));
    pump();
  });
}
export function intakeWorkerStats(){return{queued:queue.length,queuedBytes,active:Boolean(active),worker:Boolean(worker),retiring};}
