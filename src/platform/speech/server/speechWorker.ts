import { fork, type ChildProcess } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ownChild } from '../../process/server/ownedProcesses';
import type { SpeechPieceResult } from './speechRuntime';

/** The model takes about a second to load and 300 MB while it is loaded: it stays for the next sentence, then goes. */
const IDLE_MS = 30_000;
/** One piece is at most 29 seconds of sound; a slow computer needs less than half of this for it. */
const PIECE_MS = 150_000;
const MAX_WAITING = 8;
type Job = { id: number; samples: Int16Array; language: string; urgent: boolean; resolve(result: SpeechPieceResult): void; reject(error: Error): void; cleanup(): void };

/** One speech process, started by the first piece and ended when idle. Pieces wait in line; a sentence that somebody just
 * said goes before the next piece of a long recording. A cancelled piece that is being written ends the process. */
export function createSpeechWorker(options: { directory: string; dtype: string; workerFactory?: () => ChildProcess; idleMs?: number; pieceMs?: number }) {
  let worker: ChildProcess | undefined, active: Job | undefined, idle: ReturnType<typeof setTimeout> | undefined, retiring: Promise<void> | undefined, sequence = 0;
  const waiting: Job[] = [];
  const settings = { directory: options.directory, dtype: options.dtype, threads: Math.min(4, Math.max(1, Math.floor(os.availableParallelism() / 2))) };

  function retire(): Promise<void> {
    clearTimeout(idle); idle = undefined;
    const previous = worker; worker = undefined;
    if (previous) retiring = new Promise<void>((resolve) => {
      if (!previous.pid || previous.exitCode !== null || previous.signalCode !== null) return resolve();
      previous.once('exit', () => resolve()); previous.kill('SIGKILL');
    }).finally(() => { retiring = undefined; dispatch(); });
    return retiring || Promise.resolve();
  }
  function failed(instance: ChildProcess, reason: Error) {
    if (worker !== instance) return;
    const job = active; active = undefined;
    void retire();
    if (job) { job.cleanup(); job.reject(reason); }
  }
  function start() {
    if (options.workerFactory) return options.workerFactory();
    const compiled = /\.cjs$/.test(process.argv[1] || '');
    const entry = compiled ? path.join(path.dirname(process.argv[1]), 'speechModel.worker.cjs') : fileURLToPath(new URL('./speechModel.worker.ts', import.meta.url));
    const execArgv = !compiled ? ['--import', 'tsx'] : process.env.GODS_EYE_NODE_MODULES_DIR ? ['--require', path.join(path.dirname(process.argv[1]), 'workerBoot.cjs')] : [];
    const env = Object.fromEntries(['PATH', 'HOME', 'USERPROFILE', 'LANG', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'GODS_EYE_NODE_MODULES_DIR'].filter((key) => process.env[key]).map((key) => [key, process.env[key]!]));
    return fork(entry, [], { execPath: process.env.GODS_EYE_EMBEDDING_NODE || process.execPath, execArgv, env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, serialization: 'json', stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  }
  function dispatch() {
    if (active || retiring) return;
    clearTimeout(idle); idle = undefined;
    if (!waiting.length) { if (worker) { idle = setTimeout(() => void retire(), options.idleMs ?? IDLE_MS); idle.unref(); } return; }
    if (!worker) {
      try {
        const instance = worker = start();
        ownChild(instance);
        instance.on('message', (message: any) => {
          if (worker !== instance || active?.id !== message?.id) return;
          const job = active!; active = undefined; job.cleanup();
          if (message.error) job.reject(Error(String(message.error))); else job.resolve(message.result);
          dispatch();
        });
        instance.on('error', (error) => failed(instance, error));
        instance.on('exit', (code, signal) => failed(instance, Error(`The speech process ended (${signal || code}).`)));
      } catch (error) { for (const job of waiting.splice(0)) { job.cleanup(); job.reject(error instanceof Error ? error : Error(String(error))); } return; }
    }
    const job = active = waiting.shift()!, instance = worker;
    const samples = Buffer.from(job.samples.buffer, job.samples.byteOffset, job.samples.byteLength).toString('base64');
    try { instance.send({ id: job.id, samples, language: job.language, options: settings }, (error) => { if (error) failed(instance, error); }); }
    catch (error) { failed(instance, error instanceof Error ? error : Error(String(error))); }
  }
  return {
    running: () => Boolean(worker),
    write(samples: Int16Array, language: string, urgent: boolean, signal?: AbortSignal): Promise<SpeechPieceResult> {
      if (signal?.aborted) return Promise.reject(signal.reason);
      if (waiting.length >= MAX_WAITING) return Promise.reject(Object.assign(Error('Several recordings are being written. Try again when one finishes.'), { problem: 'speech-busy' }));
      return new Promise((resolve, reject) => {
        const drop = (reason: Error) => {
          const at = waiting.indexOf(job); if (at >= 0) waiting.splice(at, 1);
          job.cleanup(); reject(reason);
          if (active === job) { active = undefined; void retire(); } else dispatch();
        };
        const abort = () => drop(signal!.reason instanceof Error ? signal!.reason : new DOMException('Cancelled.', 'AbortError'));
        const timer = setTimeout(() => drop(Error('Writing the speech took too long on this computer.')), (options.pieceMs ?? PIECE_MS) * (1 + waiting.length)); timer.unref();
        const job: Job = { id: ++sequence, samples, language, urgent, resolve, reject, cleanup: () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); } };
        signal?.addEventListener('abort', abort, { once: true });
        const firstPatient = urgent ? waiting.findIndex((item) => !item.urgent) : -1;
        waiting.splice(firstPatient < 0 ? waiting.length : firstPatient, 0, job);
        dispatch();
      });
    },
    async dispose() {
      const pending = [...(active ? [active] : []), ...waiting.splice(0)]; active = undefined;
      for (const job of pending) { job.cleanup(); job.reject(new DOMException('Speech was stopped.', 'AbortError')); }
      await retire();
    },
  };
}
export type SpeechWorker = ReturnType<typeof createSpeechWorker>;
