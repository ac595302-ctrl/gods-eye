import { createHash, type Hash } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { megabytes, SPEECH_MODEL, speechModelBytes, type SpeechFile, type SpeechModel } from '../shared/speech';

const HOST = 'https://huggingface.co';
/** Bytes collected before one write: few large writes instead of a thousand small ones. */
const WRITE_BYTES = 4 * 1024 * 1024;
const FREE_AFTER = 256 * 1024 * 1024;
const QUIET_MS = 30_000;

/** The files of the speech model. Owner: this service. Place: <app data>/models/<model>/<revision>, beside the other
 * local models. Bound: exactly the listed files (80 MB). Clean-up: `remove()` from Settings, or by hand while the app is
 * closed. Recovery: download again; nothing here is anyone's data. A file has its final name only after its size and hash
 * are right; an unfinished one ends in `.partial` and the next download goes on from there. */
export function createSpeechFiles(options: { directory: string; model?: SpeechModel; fetch?: typeof fetch; freeBytes?: (directory: string) => Promise<number>; quietMs?: number }) {
  const model = options.model || SPEECH_MODEL, load = options.fetch || fetch;
  const root = path.join(options.directory, model.model, model.revision);
  const size = (file: string) => { try { return statSync(file).size; } catch { return -1; } };
  const target = (file: SpeechFile) => path.join(root, file.name);
  const whole = (file: SpeechFile) => size(target(file)) === file.bytes;
  let ready = false, running: { controller: AbortController; done: Promise<void> } | undefined, received = 0, problem = '';

  const kept = () => model.files.reduce((sum, file) => sum + (whole(file) ? file.bytes : Math.min(file.bytes, Math.max(0, size(`${target(file)}.partial`)))), 0);
  const isReady = () => ready ||= !running && model.files.every(whole);

  async function check(file: string, expected: SpeechFile, hash: Hash) {
    for await (const part of createReadStream(file, { highWaterMark: 1024 * 1024 })) hash.update(part as Buffer);
    return hash.digest('hex') === (expected.sha256 || expected.git);
  }
  const hashOf = (file: SpeechFile) => file.sha256 ? createHash('sha256') : createHash('sha1').update(`blob ${file.bytes}\0`);

  async function one(file: SpeechFile, signal: AbortSignal) {
    const partial = `${target(file)}.partial`;
    await fs.mkdir(path.dirname(partial), { recursive: true });
    let have = Math.max(0, size(partial));
    if (have > file.bytes) { await fs.rm(partial, { force: true }); have = 0; }
    if (have < file.bytes) {
      // A server that stops sending must not hold the download for ever.
      const quiet = new AbortController(), either = AbortSignal.any([signal, quiet.signal]);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const heard = () => { clearTimeout(timer); timer = setTimeout(() => quiet.abort(new Error('The download went quiet.')), options.quietMs ?? QUIET_MS); };
      heard();
      const output = await fs.open(partial, 'a', 0o600);
      try {
        const response = await load(`${HOST}/${model.model}/resolve/${model.revision}/${file.name}`, { signal: either, headers: have ? { Range: `bytes=${have}-` } : {} });
        if (!response.ok || !response.body) throw Error(`The download server answered ${response.status}.`);
        if (have && response.status !== 206) { await output.truncate(0); received -= have; have = 0; }
        let waiting: Uint8Array[] = [], held = 0;
        const write = async () => { if (held) { await output.writeFile(waiting.length === 1 ? waiting[0] : Buffer.concat(waiting)); waiting = []; held = 0; } };
        try {
          for await (const part of response.body as unknown as AsyncIterable<Uint8Array>) {
            heard();
            if (have + part.byteLength > file.bytes) throw Error('The file on the download server is not the expected one.');
            waiting.push(part); held += part.byteLength; have += part.byteLength; received += part.byteLength;
            if (held >= WRITE_BYTES) await write();
          }
        } finally { await write(); }
      } catch (error) { throw quiet.signal.aborted && !signal.aborted ? quiet.signal.reason : error; }
      finally { clearTimeout(timer); await output.close(); }
      if (have < file.bytes) throw Error('The connection ended before the file was complete.');
    }
    signal.throwIfAborted();
    if (!await check(partial, file, hashOf(file))) {
      await fs.rm(partial, { force: true }); received -= file.bytes;
      throw Error('A downloaded file was damaged and was removed. Try again.');
    }
    await fs.rename(partial, target(file));
  }

  async function all(signal: AbortSignal) {
    const missing = speechModelBytes(model) - received;
    await fs.mkdir(root, { recursive: true });
    const free = options.freeBytes ? await options.freeBytes(root) : await fs.statfs(root).then((disk) => disk.bavail * disk.bsize);
    if (free < missing + FREE_AFTER) throw Error(`There is not enough free space: the model needs ${megabytes(missing + FREE_AFTER)} MB free, and this disk has ${megabytes(free)} MB.`);
    for (const file of model.files) if (!whole(file)) await one(file, signal);
  }

  const reason = (error: unknown) => {
    const text = error instanceof Error ? error.message : String(error), code = (error as { cause?: { code?: string }; code?: string })?.cause?.code || (error as { code?: string })?.code || '';
    if (code === 'ENOSPC') return 'The disk is full. Make room, then continue.';
    if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|ECONNRESET|ETIMEDOUT|UND_ERR/.test(code) || /fetch failed|terminated/i.test(text)) return 'There is no connection to the download server. The part that is here is kept.';
    return /[.!?]$/.test(text) ? text : `${text}.`;
  };

  return {
    root,
    isReady,
    state: () => ({ model: isReady() ? 'ready' as const : running ? 'downloading' as const : 'missing' as const, received: isReady() ? speechModelBytes(model) : running ? received : kept(), total: speechModelBytes(model), ...(problem ? { problem } : {}) }),
    /** Starts the download, or joins the one that runs. Only a person's press gets here. */
    start() {
      if (running || isReady()) return;
      const controller = new AbortController();
      problem = ''; received = kept();
      const own: { controller: AbortController; done: Promise<void> } = { controller, done: Promise.resolve() };
      running = own;
      own.done = all(controller.signal).catch((error) => { if (!controller.signal.aborted) problem = reason(error); }).finally(() => { if (running === own) running = undefined; });
    },
    /** Stops the download; what is here stays for the next one. */
    async stop() { const own = running; own?.controller.abort(); await own?.done; },
    async remove() {
      const own = running; own?.controller.abort(); await own?.done;
      ready = false; problem = ''; received = 0;
      await fs.rm(path.join(options.directory, model.model), { recursive: true, force: true, maxRetries: 3 });
    },
    whenDone: () => running?.done ?? Promise.resolve(),
  };
}
export type SpeechFiles = ReturnType<typeof createSpeechFiles>;
