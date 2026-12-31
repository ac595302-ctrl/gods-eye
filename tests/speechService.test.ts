import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, stat, truncate, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { createSpeechFiles } from '../src/platform/speech/server/speechFiles';
import { createSpeechService } from '../src/platform/speech/server/speechService';
import { registerSpeechRoutes } from '../src/platform/speech/server/speechRoutes';
import { speechPieces } from '../src/platform/speech/shared/speechPieces';
import { SPEECH_LANGUAGES, SPEECH_MODEL, SPEECH_RATE, speechModelBytes, speechSamples, speechWave, type SpeechModel } from '../src/platform/speech/shared/speech';
import { writeTinySpeechModel } from './helpers/tinySpeechModel';

// Speech on this computer: the download (one button, resumed, checked, removable), the pieces, the process and the routes.
// Everything is synthetic: files of a few bytes, a local server in place of the download server, and a speech model of a
// few kilobytes that runs through the packaged runtime.
const root = await mkdtemp(path.join(os.tmpdir(), 'godseye-speech-test-'));
const until = async (check: () => boolean, ms = 5000) => { const end = Date.now() + ms; while (!check()) { if (Date.now() > end) throw Error('Waited too long.'); await new Promise((resolve) => setTimeout(resolve, 5)); } };
const tone = (seconds: number, level = 6000) => { const samples = new Int16Array(Math.round(seconds * SPEECH_RATE)); for (let at = 0; at < samples.length; at += 1) samples[at] = Math.round(level * Math.sin(at / 9)); return samples; };
const join = (...parts: Int16Array[]) => { const out = new Int16Array(parts.reduce((sum, part) => sum + part.length, 0)); let at = 0; for (const part of parts) { out.set(part, at); at += part.length; } return out; };

try {
  // The pinned list: an exact revision, a hash for each file, the size the button names.
  assert.match(SPEECH_MODEL.revision, /^[0-9a-f]{40}$/);
  for (const file of SPEECH_MODEL.files) assert.ok('sha256' in file ? /^[0-9a-f]{64}$/.test(file.sha256) : /^[0-9a-f]{40}$/.test(file.git), file.name);
  assert.equal(speechModelBytes(), 79_664_191);
  assert.equal(new Set(SPEECH_LANGUAGES).size, 99);

  // Recordings: only a 16 kHz mono 16-bit WAV of the allowed length is read, and it comes back unchanged.
  const wave = speechWave([tone(1), tone(.5)]);
  assert.deepEqual(speechSamples(Buffer.from(wave))!.subarray(0, 40), tone(1).subarray(0, 40));
  assert.equal(speechSamples(Buffer.from(wave))!.length, SPEECH_RATE * 1.5);
  const wrong = wave.slice(0); new DataView(wrong).setUint32(24, 44_100, true);
  assert.equal(speechSamples(new Uint8Array(wrong)), null); assert.equal(speechSamples(new Uint8Array(20)), null); assert.equal(speechSamples(new Uint8Array(wave), 1), null);
  assert.throws(() => speechWave([]), /No sound/); assert.throws(() => speechWave([tone(61)], 60), /one minute/);

  // Pieces: silence is left out, a long recording is cut in a pause, nothing spoken is lost.
  assert.deepEqual(speechPieces(new Int16Array(SPEECH_RATE * 40)), []);
  const spoken = join(new Int16Array(SPEECH_RATE * 3), tone(22), new Int16Array(SPEECH_RATE), tone(20), new Int16Array(SPEECH_RATE * 5));
  const pieces = speechPieces(spoken);
  assert.equal(pieces.length, 2);
  assert.ok(pieces[0].start >= SPEECH_RATE * 2.7 && pieces[0].start <= SPEECH_RATE * 3, 'the silent start is left out');
  assert.ok(pieces[0].end >= SPEECH_RATE * 25 && pieces[0].end <= SPEECH_RATE * 26, `cut in the pause (${pieces[0].end / SPEECH_RATE})`);
  assert.ok(pieces[1].start <= SPEECH_RATE * 26 && pieces[1].end >= SPEECH_RATE * 46);
  const loud = speechPieces(tone(100));
  assert.ok(loud.every((piece) => piece.end - piece.start <= SPEECH_RATE * 29)); assert.equal(loud[0].start, 0); assert.equal(loud.at(-1)!.end, SPEECH_RATE * 100);
  for (let at = 1; at < loud.length; at += 1) assert.equal(loud[at].start, loud[at - 1].end, 'speech without a pause has no gap');
  // A memo of the longest length stays within the thirty passages it can hold.
  assert.ok(speechPieces(tone(25 * 60), 60, 1 / 6).length <= 30);

  // The download server: synthetic files, ranges, and faults to order.
  const contents = new Map([['config.json', Buffer.from('{"synthetic":true}')], ['onnx/part.onnx', Buffer.alloc(300_000, 7)]]);
  const model: SpeechModel = { model: 'synthetic/speech', revision: 'a'.repeat(40), dtype: 'q8', runtime: 'test', licence: 'none', files: [
    { name: 'config.json', bytes: 18, git: createHash('sha1').update('blob 18\0').update(contents.get('config.json')!).digest('hex') },
    { name: 'onnx/part.onnx', bytes: 300_000, sha256: createHash('sha256').update(contents.get('onnx/part.onnx')!).digest('hex') } ] };
  const asked: { url: string; range: string }[] = [];
  let fault: 'none' | 'cut' | 'damaged' | 'offline' | 'gone' | 'quiet' = 'none';
  const load: typeof fetch = async (input, init) => {
    const url = String(input), range = new Headers(init?.headers).get('range') || '';
    asked.push({ url, range });
    if (fault === 'offline') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    if (fault === 'gone') return new Response('', { status: 503 });
    let bytes = contents.get(url.split(`/${model.revision}/`)[1])!;
    if (fault === 'damaged') bytes = Buffer.alloc(bytes.length, 1);
    const from = Number(/bytes=(\d+)-/.exec(range)?.[1] || 0), rest = bytes.subarray(from);
    const parts = fault === 'cut' && rest.length > 100_000 ? [rest.subarray(0, 60_000), rest.subarray(60_000, 100_000)] : [rest];
    return new Response(new ReadableStream({ start(controller) {
      for (const part of parts) controller.enqueue(new Uint8Array(part));
      if (fault === 'quiet') { init?.signal?.addEventListener('abort', () => controller.error(init.signal!.reason)); return; }
      controller.close();
    } }), { status: from ? 206 : 200 });
  };
  const directory = path.join(root, 'models'), files = createSpeechFiles({ directory, model, fetch: load, quietMs: 60 });
  assert.deepEqual(files.state(), { model: 'missing', received: 0, total: 300_018 });
  assert.equal(asked.length, 0, 'reading the state asks no server');
  fault = 'cut'; files.start(); assert.equal(files.state().model, 'downloading'); files.start(); await files.whenDone();
  assert.equal(files.state().model, 'missing'); assert.match(files.state().problem!, /connection ended/); assert.equal(files.state().received, 100_018, 'the part that arrived is kept');
  assert.equal(asked.length, 2, 'a second press joins the running download');
  // The app starts again: the next download goes on where this one ended.
  fault = 'none'; asked.length = 0;
  const later = createSpeechFiles({ directory, model, fetch: load });
  assert.equal(later.state().received, 100_018);
  later.start(); await later.whenDone();
  assert.deepEqual(later.state(), { model: 'ready', received: 300_018, total: 300_018 });
  assert.deepEqual(asked.map((item) => item.range), ['bytes=100000-'], 'a whole file is not asked again');
  assert.ok(asked[0].url.startsWith(`https://huggingface.co/synthetic/speech/resolve/${'a'.repeat(40)}/`));
  assert.deepEqual(await readFile(path.join(later.root, 'onnx/part.onnx')), contents.get('onnx/part.onnx'));
  assert.ok(!(await readdir(path.join(later.root, 'onnx'))).some((name) => name.endsWith('.partial')));
  await later.remove(); assert.equal(later.state().model, 'missing'); assert.equal(existsSync(path.join(directory, 'synthetic/speech')), false);
  fault = 'damaged'; later.start(); await later.whenDone();
  assert.match(later.state().problem!, /damaged and was removed/); assert.equal(later.state().received, 0);
  fault = 'offline'; later.start(); await later.whenDone(); assert.match(later.state().problem!, /no connection to the download server/);
  fault = 'gone'; later.start(); await later.whenDone(); assert.match(later.state().problem!, /answered 503/);
  fault = 'quiet'; files.start(); await files.whenDone(); assert.match(files.state().problem!, /went quiet/); await files.remove();
  const full = createSpeechFiles({ directory, model, fetch: load, freeBytes: async () => 1000 });
  asked.length = 0; full.start(); await full.whenDone(); assert.match(full.state().problem!, /not enough free space/); assert.equal(asked.length, 0);
  // Stop: no error, the part stays.
  fault = 'quiet'; const stopped = createSpeechFiles({ directory, model, fetch: load }); stopped.start(); await until(() => stopped.state().received > 0); await stopped.stop();
  assert.equal(stopped.state().problem, undefined); assert.equal(stopped.state().model, 'missing'); await stopped.remove();

  // The service over a stand-in process: order, cancelling, the idle end, what is left out.
  type Sent = { id: number; samples: string; language: string };
  class Stand extends EventEmitter {
    pid = 4_000_000; exitCode: number | null = null; signalCode: string | null = null; sent: Sent[] = [];
    send(message: Sent) { this.sent.push(message); return true; }
    kill() { this.signalCode = 'SIGKILL'; this.emit('exit', null, 'SIGKILL'); return true; }
    answer(result: object) { this.emit('message', { id: this.sent.at(-1)!.id, result: { text: '', language: 'en', silence: 0, confidence: -.2, ...result } }); }
  }
  fault = 'none';
  const processes: Stand[] = [];
  const service = createSpeechService({ directory, settings: path.join(root, 'speech.json'), model, fetch: load, workerFactory: () => { const next = new Stand(); processes.push(next); return next as never; }, idleMs: 40 });
  await assert.rejects(service.write(tone(1)), (error: any) => error.problem === 'speech-model-needed' && /needs a model/.test(error.message));
  assert.equal(processes.length, 0);
  service.download(); await service.whenDownloaded(); assert.equal(service.state().model, 'ready');
  assert.equal(service.state().language, 'auto');
  service.setLanguage('de'); assert.deepEqual(JSON.parse(await readFile(path.join(root, 'speech.json'), 'utf8')), { language: 'de' });
  assert.throws(() => service.setLanguage('klingon'), /from the list/);
  assert.equal(createSpeechService({ directory, settings: path.join(root, 'speech.json'), model }).state().language, 'de', 'the choice is there after a restart');
  const long = service.write(join(tone(25), new Int16Array(SPEECH_RATE), tone(25)));
  const [first] = processes; await until(() => first.sent.length === 1); assert.equal(first.sent[0].language, 'de');
  const urgent = service.write(tone(2), { urgent: true });
  first.answer({ text: 'erster Teil', language: 'de' }); await until(() => first.sent.length === 2);
  assert.ok(first.sent[1].samples.length < first.sent[0].samples.length / 5, 'a sentence that somebody just said goes before the rest of a long recording');
  first.answer({ text: 'ein Satz', language: 'de' }); assert.equal((await urgent).text, 'ein Satz');
  await until(() => first.sent.length === 3); first.answer({ text: 'zweiter Teil', language: 'de' });
  assert.deepEqual(await long, { text: 'erster Teil zweiter Teil', provider: 'Speech model on this computer', language: 'de' });
  for (const guess of [{ text: 'Thank you.', silence: .9 }, { text: 'la la la', confidence: -1.4 }]) { const quiet = service.write(tone(2)); await until(() => first.sent.length > 3); await new Promise((resolve) => setImmediate(resolve)); first.answer(guess); assert.equal((await quiet).text, '', 'a guess over noise is not shown as speech'); }
  await until(() => first.signalCode === 'SIGKILL'); assert.equal(service.running(), false, 'the process ends when idle');
  const stop = new AbortController(), cancelled = service.write(tone(2), { signal: stop.signal }); await until(() => processes.length === 2 && processes[1].sent.length === 1);
  stop.abort(); await assert.rejects(cancelled, /abort/i); assert.equal(processes[1].signalCode, 'SIGKILL', 'cancelling ends the work, not only the waiting');
  const broken = service.write(tone(2)); await until(() => processes.length === 3 && processes[2].sent.length === 1);
  const said = console.error; console.error = () => undefined;
  processes[2].emit('exit', 1, null); await assert.rejects(broken, (error: any) => error.problem === 'speech-failed' && /Try again/.test(error.message)); console.error = said;
  const many = Array.from({ length: 4 }, () => service.write(tone(1)).catch(() => undefined)); await assert.rejects(service.write(tone(1)), (error: any) => error.problem === 'speech-busy');
  await service.dispose(); await Promise.all(many);
  await service.remove(); assert.equal(service.state().model, 'missing');

  // The routes and the real process with the packaged runtime, on a synthetic model of a few kilobytes.
  const tiny: SpeechModel = { model: 'synthetic/tiny', revision: 'b'.repeat(40), dtype: 'q8', runtime: SPEECH_MODEL.runtime, licence: 'none', files: SPEECH_MODEL.files.map((file) => ({ name: file.name, bytes: 0 })) };
  const place = path.join(directory, tiny.model, tiny.revision);
  await writeTinySpeechModel(place, { words: ['guten', 'Tag', 'zusammen'], language: 'de' });
  for (const file of tiny.files as { name: string; bytes: number }[]) file.bytes = (await stat(path.join(place, file.name))).size;
  const real = createSpeechService({ directory, settings: path.join(root, 'none', 'speech.json'), model: tiny, idleMs: 200 });
  const app = express(); app.use(express.json());
  const open: express.RequestHandler = (_req, _res, next) => next();
  registerSpeechRoutes(app, { read: open, mutate: open, assertOperator: () => undefined, service: real, decoder: async () => false });
  const server = http.createServer(app); await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/speech/`;
  const post = (body: ArrayBuffer | Buffer, query = '') => fetch(`${origin}text${query}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body });
  try {
    const state = await (await fetch(`${origin}state`)).json();
    assert.equal(state.model, 'ready'); assert.equal(state.decoder, false); assert.equal(state.language, 'auto');
    assert.equal(real.running(), false, 'reading the state starts no process');
    const heard = await post(speechWave([tone(2)])); const words = await heard.json();
    assert.equal(heard.status, 200, JSON.stringify(words)); assert.deepEqual(words, { text: 'guten Tag zusammen', provider: 'Speech model on this computer', language: 'de' }, 'the language is heard, not assumed to be English');
    assert.equal((await fetch(`${origin}language`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"language":"en"}' }).then((response) => response.json())).language, 'en');
    assert.equal((await (await post(speechWave([tone(1)]), '?for=recording')).json()).language, 'en', 'a chosen language is used');
    assert.equal((await post(Buffer.from('not a recording'))).status, 400);
    assert.equal((await post(speechWave([new Int16Array(SPEECH_RATE)]))).status, 200);
    assert.equal((await fetch(`${origin}language`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"language":"??"}' })).status, 400);
    await until(() => !real.running(), 8000);
    // A piece where nobody speaks: the model says so itself, and no invented words come back.
    await writeTinySpeechModel(place, { words: ['Thanks'], language: 'en', silence: true });
    assert.equal((await (await post(speechWave([tone(1, 400)]))).json()).text, '');
    // Files that were damaged by hand: a plain answer with the way out.
    await until(() => !real.running(), 8000); await truncate(path.join(place, 'config.json'), 5);
    console.error = () => undefined; const failed = await post(speechWave([tone(1)])); console.error = said;
    assert.equal(failed.status, 500); assert.match((await failed.json()).error, /remove the speech model in Settings/);
    assert.equal((await fetch(`${origin}model`, { method: 'DELETE' }).then((response) => response.json())).model, 'missing');
    const needed = await post(speechWave([tone(1)])); assert.equal(needed.status, 409); assert.equal((await needed.json()).problem, 'speech-model-needed');
  } finally { server.closeAllConnections(); server.close(); await real.dispose(); }
} finally { await rm(root, { recursive: true, force: true, maxRetries: 3 }); }
console.log('Speech on this computer: download, resume, check, removal, pieces, order, cancelling, idle end, language and routes passed.');
