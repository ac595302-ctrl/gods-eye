import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { registerNodeBuildRoute } from '../src/features/neural-map/server/nodeBuildRoute';

/** A Build with a map tab over real HTTP: the request may go, the run stays. Stand-in engine; no model calls. */
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ge-build-route-'));
const status: any = { id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', efforts: ['low'] }] };
const spec = { version: 1, title: 'Fixture bridge', summary: 'Illustration.', space: 'object', basis: { kind: 'illustration', note: 'Synthetic test' }, groups: [{ id: 'g', label: 'Deck' }], parts: [{ id: 'deck', label: 'Deck', group: 'g', shape: 'box', size: [4, .2, 1], at: [0, 0, 0], count: 200, details: [] }], points: [], links: [], arrangements: [{ id: 'assembled', label: 'Assembled', description: 'Whole', axes: [{ label: 'Illustrated' }], layout: 'as-built' }] };
const text = JSON.stringify(spec), asked: any[] = [];
let reply: (input: any) => Promise<string> = async () => text, slots = 0;
const engine: any = { id: 'codex', run: async (input: any) => { asked.push(input); return reply(input); } };
const serve = async () => {
  const app = express(); app.use(express.json({ limit: '12mb' }));
  registerNodeBuildRoute(app, { guards: [(_req, _res, next) => next()], reserve: () => { if (slots >= 3) return null; slots++; return () => { slots--; }; }, status: async () => status, engine: () => engine, root, access: async () => ({ missing: 0, changed: 0 }) });
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  return { url: `http://127.0.0.1:${(server.address() as any).port}/api/connectors/research/node-scene`, close: async () => { server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())); } };
};
const post = (url: string, workspaceId: string, signal?: AbortSignal, extra = {}) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' }, signal, body: JSON.stringify({ model: 'fixture', effort: 'low', request: 'A bridge', ...extra, job: { workspaceId, screen: { draft: 'my scene' } } }) });
const lines = async (response: Response) => (await response.text()).split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(event => event.type !== 'heartbeat');
const until = async (check: () => boolean | Promise<boolean>) => { for (let index = 0; index < 200; index++) { if (await check()) return; await new Promise(done => setTimeout(done, 20)); } throw Error('This did not happen in four seconds.'); };
const jobsOf = async (url: string, workspace: string) => (await (await fetch(`${url}/jobs?workspace=${workspace}`)).json()).jobs as any[];
try {
  let one = await serve(), finish = () => {};
  // The page is reloaded while the model writes.
  reply = input => new Promise((done, fail) => { input.session.onThreadId('thread-1'); input.onText(text.slice(0, 120)); finish = () => done(text); input.signal.addEventListener('abort', () => fail(Error('Stopped')), { once: true }); });
  const page = new AbortController(), response = await post(one.url, 'map-1', page.signal), reader = response.body!.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /"type":"job"/); await until(() => asked.length === 1);
  assert.equal(asked[0].session.directory.startsWith(root), true, 'the conversation is in the job\'s own folder'); assert.equal(asked[0].capabilityProfile, 'scene-building');
  page.abort(); await reader.cancel().catch(() => {}); await new Promise(done => setTimeout(done, 60));
  assert.equal(asked[0].signal.aborted, false, 'the run goes on'); assert.equal(slots, 1);
  assert.equal((await post(one.url, 'map-1')).status, 409, 'the same map has one Build');
  const [job] = await jobsOf(one.url, 'map-1'); assert.equal(job.state, 'running'); assert.equal(JSON.stringify(job).includes('my scene'), false);
  const found = await (await fetch(`${one.url}/jobs/${job.id}`)).json(); assert.deepEqual([found.screen.draft, found.body.request, found.body.job], ['my scene', 'A bridge', undefined]);
  const attached = fetch(`${one.url}/jobs/${job.id}/events`).then(lines); await new Promise(done => setTimeout(done, 40)); finish();
  const events = await attached; assert.equal(events.at(-1).type, 'complete', events.at(-1).message); assert.equal(events.at(-1).result.spec.title, 'Fixture bridge'); assert.equal(slots, 0, 'the place is given back');
  assert.equal((await fetch(`${one.url}/jobs/${job.id}`, { method: 'DELETE' })).ok, true); assert.deepEqual(await fs.readdir(root), []);

  // Stop from the screen. A second map works at the same time.
  asked.length = 0; const a = post(one.url, 'map-1').then(lines), b = post(one.url, 'map-2').then(lines); await until(() => asked.length === 2);
  const [first] = await jobsOf(one.url, 'map-1'); await fetch(`${one.url}/jobs/${first.id}/stop`, { method: 'POST' });
  assert.equal((await a).at(-1).type, 'stopped'); assert.equal(asked.filter(input => input.signal.aborted).length, 1); finish(); await Promise.race([b, new Promise(done => setTimeout(done, 300))]);
  for (const item of await jobsOf(one.url, 'map-2')) await fetch(`${one.url}/jobs/${item.id}/stop`, { method: 'POST' });

  // The connection to the model breaks. Continue opens the same conversation, without the request and pictures again.
  asked.length = 0; reply = async input => { input.session.onThreadId('thread-7'); input.onText(text.slice(0, 120)); throw Error('The connection to the model ended.'); };
  const broken = await lines(await post(one.url, 'map-1')); assert.deepEqual([broken.at(-1).type, broken.at(-1).interrupted, broken.at(-1).sameConversation], ['error', true, true]);
  await one.close(); one = await serve();
  const [cut] = await jobsOf(one.url, 'map-1'); assert.equal(cut.state, 'interrupted'); assert.equal(asked.length, 1, 'opening the app starts nothing');
  reply = async input => { assert.equal(input.session.threadId, 'thread-7'); assert.match(input.prompt, /Write the complete scene again/); assert.equal(input.attachments.length, 0); input.session.onThreadId('thread-7'); input.onText(text); return text; };
  await fetch(`${one.url}/jobs/${cut.id}/continue`, { method: 'POST' }); await until(async () => (await jobsOf(one.url, 'map-1'))[0].state === 'done');
  const went = await lines(await fetch(`${one.url}/jobs/${cut.id}/events`)); assert.match(went.at(-1).result.note, /went on in the same model conversation/); assert.equal(asked.length, 2);

  // A conversation that cannot be opened: the Build starts again and says so.
  asked.length = 0; reply = async input => { input.session.onThreadId('thread-8'); throw Error('The connection to the model ended.'); };
  await lines(await post(one.url, 'map-1')); const [gone] = await jobsOf(one.url, 'map-1');
  reply = async input => { if (input.session.threadId) throw Object.assign(Error('thread/resume failed'), { code: 'protocol' }); input.session.onThreadId('thread-9'); return text; };
  await fetch(`${one.url}/jobs/${gone.id}/continue`, { method: 'POST' }); await until(async () => (await jobsOf(one.url, 'map-1'))[0].state === 'done');
  const again = await lines(await fetch(`${one.url}/jobs/${gone.id}/events`)); assert.match(again.at(-1).result.note, /started again from your request/); assert.equal(asked.length, 3); assert.match(asked[2].prompt, /A bridge/);
  // A missing sign-in is told, and does not start a second paid try.
  asked.length = 0; reply = async input => { input.session.onThreadId('thread-10'); throw Error('The connection to the model ended.'); }; await lines(await post(one.url, 'map-1'));
  reply = async () => { throw Object.assign(Error('Sign in to Codex.'), { code: 'auth' }); }; const [signedOut] = await jobsOf(one.url, 'map-1');
  await fetch(`${one.url}/jobs/${signedOut.id}/continue`, { method: 'POST' }); await until(async () => (await jobsOf(one.url, 'map-1'))[0].error === 'Sign in to Codex.'); assert.equal(asked.length, 2);
  assert.equal((await jobsOf(one.url, 'map-1'))[0].state, 'interrupted');
  await one.close(); console.log('Build jobs over HTTP: reload, attach, two maps, stop, restart, continue in the same conversation and the plain fallback passed. No model calls.');
} catch (error) { console.error(error); process.exitCode = 1; }
await fs.rm(root, { recursive: true, force: true });
process.exit();
