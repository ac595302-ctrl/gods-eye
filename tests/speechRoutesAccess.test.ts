import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import express, { type Request, type RequestHandler } from 'express';
import { registerSpeechRoutes } from '../src/platform/speech/server/speechRoutes';
import { SpeechError, type SpeechService } from '../src/platform/speech/server/speechService';
import { SPEECH_RATE, SPEECH_WAVE_BYTES, speechWave } from '../src/platform/speech/shared/speech';

// Who may use speech: only the operator at this computer. The checks of the old address (/api/connectors/research/dictation),
// for every new one. The service is a stand-in that only counts what reached it.
const reached: string[] = [];
const service = {
  state: () => { reached.push('state'); return { model: 'missing', language: 'auto' }; },
  download: async () => { reached.push('download'); }, stop: () => { reached.push('stop'); }, remove: async () => { reached.push('remove'); },
  setLanguage: async (language: string) => { reached.push('language'); if (!language) throw new SpeechError('speech-failed', 'Choose a language.'); },
  write: async () => { reached.push('write'); return { text: 'Synthetic words', provider: 'Stand-in', language: 'en' }; },
} as unknown as SpeechService;
const guard: RequestHandler = (req, res, next) => { if (req.get('x-fixture-host') !== 'local') { res.status(401).json({ error: 'Local operator required.' }); return; } next(); };
const app = express(); app.use(express.json({ limit: '32kb' }));
registerSpeechRoutes(app, { read: guard, mutate: guard, service, decoder: async () => true,
  assertOperator: (actor) => { if ((actor as Request).get('x-fixture-role') !== 'operator') throw new Error('Not operator'); } });
const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/speech`;
const operator = { 'x-fixture-host': 'local', 'x-fixture-role': 'operator' }, sound = { 'content-type': 'application/octet-stream' };
const recording = speechWave([new Int16Array(SPEECH_RATE).fill(4000)]);
const all: Array<[string, string, Record<string, string>, BodyInit?]> = [['GET', '/state', {}], ['POST', '/model', {}], ['POST', '/model/stop', {}], ['DELETE', '/model', {}],
  ['PUT', '/language', { 'content-type': 'application/json' }, '{"language":"de"}'], ['POST', '/text', sound, recording]];
try {
  for (const [method, path, own, body] of all) {
    const ask = (headers: Record<string, string>) => fetch(root + path, { method, headers: { ...own, ...headers }, ...(body ? { body } : {}) });
    assert.equal((await ask({})).status, 401, `${method} ${path}: another computer`);
    for (const key of ['Bearer gek_v1.fixture', 'bearer GEK_v1.fixture']) assert.equal((await ask({ ...operator, authorization: key })).status, 403, `${method} ${path}: an agent key`);
    assert.equal((await ask({ ...operator, 'x-fixture-role': 'agent' })).status, 403, `${method} ${path}: the agent role`);
    assert.deepEqual(reached, [], `${method} ${path}: nothing reached the service`);
    const allowed = await ask(operator);
    assert.equal(allowed.status, 200, `${method} ${path}: the operator`); assert.equal(allowed.headers.get('cache-control'), 'no-store');
    assert.ok(reached.length > 0); reached.length = 0;
  }
  const state = await (await fetch(`${root}/state`, { headers: operator })).json(); assert.equal(state.decoder, true); assert.equal(state.model, 'missing');
  // An empty body, another kind of body, and a body that is no recording: a plain answer, nothing is written down.
  reached.length = 0;
  for (const [headers, body] of [[{}, undefined], [{ 'content-type': 'application/json' }, '{}'], [sound, 'Not a recording'], [sound, recording.slice(0, 20)]] as const)
    assert.equal((await fetch(`${root}/text`, { method: 'POST', headers: { ...operator, ...headers }, ...(body ? { body } : {}) })).status, 400);
  assert.equal((await fetch(`${root}/language`, { method: 'PUT', headers: { ...operator, 'content-type': 'application/json' }, body: '{}' })).status, 400);
  assert.ok(!reached.includes('write'));
  // Three minutes is the limit: one byte more is refused in words; an agent is refused before its recording is read.
  const long = await fetch(`${root}/text`, { method: 'POST', headers: { ...operator, ...sound }, body: Buffer.alloc(SPEECH_WAVE_BYTES + 1) });
  assert.equal(long.status, 413); assert.match((await long.json()).error, /longer than three minutes/); assert.equal(long.headers.get('cache-control'), 'no-store');
  assert.equal((await fetch(`${root}/text`, { method: 'POST', headers: { ...operator, ...sound, authorization: 'Bearer gek_v1.fixture' }, body: Buffer.alloc(4000) })).status, 403);
  assert.ok(!reached.includes('write'));
} finally { server.closeAllConnections(); server.close(); }
console.log('Speech routes: other computers, agent keys and the agent role are refused; answers are not stored; wrong and long recordings get a plain answer.');
