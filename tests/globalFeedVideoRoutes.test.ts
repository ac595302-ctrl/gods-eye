import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { registerVideoRoutes } from '../src/features/global-feed/server/video/videoRoutes';
import { SpeechError } from '../src/platform/speech/server/speechService';

// The video routes over HTTP with a fake network (SYNTHETIC): status never reveals the key, comments refuse without a
// key and with a bad ID, the key check reports YouTube's own refusal, and transcription accepts only X's video host.
const env: Record<string, string | undefined> = {};
const fetched: Array<{ url: string; key?: string }> = [];
const respond = (body: unknown, status = 200) => ({ response: new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }) });
let heard: undefined | (() => Promise<{ text: string }>), sends: Uint8Array | undefined;
const app = express();
app.use(express.json());
const allow: express.RequestHandler = (_req, _res, next) => next();
registerVideoRoutes(app, { read: allow, mutate: allow, store: () => new IntelRuntimeStore(':memory:'), getEnv: (name) => env[name], get transcribe() { return heard; },
  safeFetch: async (url, init) => { if (sends && url.startsWith('https://video.twimg.com/')) return { response: new Response(sends) } as never; fetched.push({ url, key: (init.headers as Record<string, string>)?.['X-Goog-Api-Key'] }); return url.startsWith('https://www.googleapis.com/') ? respond({ error: { errors: [{ reason: 'keyInvalid' }] } }, 400) : respond({}, 404); } });
const server = app.listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const call = (path: string, init?: RequestInit) => fetch(base + path, init).then(async (response) => ({ status: response.status, body: await response.json() as any }));
try {
  const status = await call('/api/global-feed/videos/status');
  assert.deepEqual([status.status, status.body.youtube.keyConfigured, JSON.stringify(status.body).includes('secret')], [200, false, false]);
  assert.equal((await call('/api/global-feed/videos/abcDEF12345/comments')).body.problem, 'no_key');
  env.YOUTUBE_API_KEY = 'secret-test-key';
  assert.equal((await call('/api/global-feed/videos/status')).body.youtube.keyConfigured, true);
  assert.ok(!JSON.stringify((await call('/api/global-feed/videos/status')).body).includes('secret-test-key'), 'the key never reaches the page');
  assert.equal((await call('/api/global-feed/videos/not-an-id/comments')).status, 400);
  const check = await call('/api/global-feed/videos/youtube-key/check', { method: 'POST' });
  assert.deepEqual([check.status, check.body.problem], [400, 'key_invalid']);
  assert.ok(fetched.every((entry) => !entry.url.includes('secret-test-key')) && fetched.at(-1)!.key === 'secret-test-key', 'the key travels in the header only');
  const post = (url: unknown) => call('/api/global-feed/videos/transcribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
  for (const url of ['https://evil.example/a.mp4', 'http://video.twimg.com/a.mp4', 'https://video.twimg.com/a.m3u8', 'https://v.redd.it/a/DASH_720.mp4', 'not a url', 42]) assert.equal((await post(url)).status, 400, String(url));
  const clip = 'https://video.twimg.com/ext_tw_video/1/pu/vid/640x360/a.mp4', untouched = fetched.length;
  const needed = await post(clip);
  assert.deepEqual([needed.status, needed.body.problem, fetched.length], [409, 'speech-model-needed', untouched], 'without the speech model no clip is read');
  heard = async () => ({ text: 'Synthetic words.' });
  const before = fetched.length;
  const missing = await post(clip);
  assert.deepEqual([missing.status, missing.body.error, fetched.length], [422, 'X did not return the video file.', before + 1], 'an allowed file is fetched once, through the guarded transport');
  sends = new Uint8Array([1, 2, 3, 4]);
  assert.deepEqual([(await post(clip)).body.text, (await post(clip)).body.provider], ['Synthetic words.', 'Speech model on this computer']);
  // A computer that cannot open sound files: the page gets the clip and opens it.
  heard = async () => { throw new SpeechError('speech-decode', 'No tool.'); };
  const raw = await fetch(base + '/api/global-feed/videos/transcribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: clip }) });
  assert.equal(raw.headers.get('content-type'), 'application/octet-stream'); assert.deepEqual([...new Uint8Array(await raw.arrayBuffer())], [1, 2, 3, 4]);
  assert.equal(JSON.parse(decodeURIComponent(raw.headers.get('x-speech-about')!)).provider, 'Speech model on this computer');
  console.log('Global Feed video routes: key kept server-side, comments and key check refusals named, transcription only from X’s video host.');
} finally { server.close(); }
