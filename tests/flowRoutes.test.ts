import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import express, { type RequestHandler } from 'express';
import { makeFlow, makeStep, type Flow, type FlowListItem } from '../src/features/automation/runtime/flowModel';
import { flowFromModelDraft } from '../src/features/automation/runtime/flowModelDraft';
import { registerFlowRoutes } from '../src/features/automation/server/flowRoutes';
import { createFlowStore } from '../src/features/automation/server/flowStore';

/** The requests of workflows over a real local connection and a real store. The model is a stand-in: no model runs. */
const directory = mkdtempSync(path.join(tmpdir(), 'ge-flow-routes-')), db = new Database(path.join(directory, 'flows.sqlite')), store = createFlowStore(db);
const guards: string[] = [], pass = (name: string): RequestHandler => (_req, _res, next) => { guards.push(name); next(); };
let reply = '', calls: { instructions: string; prompt: string; tools: number }[] = [], hang = false, modelStopped = 0, previewStopped = 0;
const models: any = {
  status: async () => ({ engines: [{ id: 'codex', name: 'Codex', installed: true, authenticated: true, models: [{ id: 'test-model', efforts: ['low'] }] }] }),
  engine: () => ({ run: async (input: any) => {
    calls.push({ instructions: input.developerInstructions, prompt: input.prompt, tools: input.tools.length });
    if (hang) await new Promise((_resolve, reject) => input.signal.addEventListener('abort', () => { modelStopped += 1; reject(input.signal.reason); }, { once: true }));
    return reply;
  } }),
};
const app = express();
registerFlowRoutes(app, { read: pass('read'), mutate: pass('mutate'), store: () => store, models, preview: async (_ask, signal) => new Promise((resolve, reject) => {
  if (!hang) { resolve({ items: [], total: 0 }); return; }
  signal.addEventListener('abort', () => { previewStopped += 1; reject(signal.reason); }, { once: true });
}) });
const server = app.listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/tools/flows`;
const call = async (method: string, url: string, body?: unknown, more: RequestInit = {}) => { const response = await fetch(base + url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }), headers: { 'Content-Type': 'application/json' }, ...more }); return { status: response.status, body: await response.json() as any, cache: response.headers.get('cache-control') }; };
const until = async (test: () => boolean) => { for (let turn = 0; turn < 200 && !test(); turn += 1) await new Promise(resolve => setTimeout(resolve, 5)); assert.ok(test()); };
const choice = { engine: 'codex', model: 'test-model', effort: 'low' }, quiet = console.error;

try {
  // --- The saved list, and a run from its start to its end. -------------------------------------------------------------
  const flow = makeFlow({ name: 'Port news', steps: [makeStep('find-news', { words: 'Panama ports' }), makeStep('report')], when: { kind: 'every', minutes: 60 } });
  assert.equal((await call('PUT', `/${flow.id}`, flow)).status, 200);
  const on = await call('PUT', `/${flow.id}`, { ...flow, on: true });
  assert.equal(on.status, 400); assert.match(on.body.error, /uses an AI model\. Choose first/, 'a step with a model is not switched on without an answer');
  const saved = await call('PUT', `/${flow.id}`, { ...flow, on: true, allowModelAlone: false });
  assert.equal(saved.status, 200); assert.equal((saved.body.flow as FlowListItem).on, true);
  assert.equal((await call('PUT', '/other-flow', flow)).status, 400);
  const list = await call('GET', ''); assert.deepEqual([list.body.flows.length, list.cache], [1, 'no-store']);
  const begun = (await call('POST', '/runs', { flow: saved.body.flow, owner: 'window-a' })).body.work, id = begun.run.id;
  assert.equal((await call('POST', `/runs/${id}/step`, { owner: 'window-b', step: begun.run.steps[0], items: [] })).status, 409, 'another window cannot write into it');
  assert.equal((await call('POST', `/runs/${id}/step`, { owner: 'window-a', step: { ...begun.run.steps[0], state: 'done', count: 1, sentence: '1 story.' }, items: [{ id: 'story:1', kind: 'article', title: 'One' }] })).status, 200);
  assert.equal((await call('POST', `/runs/${id}/end`, { owner: 'window-a', end: { state: 'finished' } })).status, 400);
  assert.equal((await call('POST', `/runs/${id}/end`, { owner: 'window-a', end: { state: 'done', sentence: 'Done.' } })).body.run.state, 'done');
  assert.equal((await call('GET', `/runs?flow=${flow.id}`)).body.runs.length, 1);
  assert.equal((await call('GET', '/runs/run-that-is-gone')).status, 404); assert.equal((await call('GET', '/runs/a%2Fb')).status, 400);

  // --- An agent key reads and changes nothing here, and each route asks its own guard. --------------------------------------
  const agent = { headers: { 'Content-Type': 'application/json', Authorization: 'Bearer gek_v1.test' } };
  for (const [method, url] of [['GET', ''], ['PUT', `/${flow.id}`], ['DELETE', `/${flow.id}`], ['POST', '/runs'], ['POST', '/answer'], ['POST', '/draft'], ['POST', '/preview']] as const) assert.equal((await call(method, url, method === 'GET' ? undefined : {}, agent)).status, 403, `${method} ${url}`);
  guards.length = 0; await call('GET', ''); await call('POST', '/runs/claim', { owner: 'window-a' }); assert.deepEqual(guards, ['read', 'mutate']);

  // --- "Ask a model": one call, no tools, every result with its number and an equal part of the room. ------------------------
  calls = []; reply = 'The port is open [2].';
  const items = [{ title: 'A long one', text: 'word '.repeat(2_400) }, ...Array.from({ length: 39 }, (_, index) => ({ title: `Story ${index + 2}`, text: 'word '.repeat(2_000), source: 'A paper' }))];
  const answered = await call('POST', '/answer', { ...choice, task: 'Is the port open?', items });
  assert.deepEqual(answered.body, { answer: 'The port is open [2].', used: 40 }); assert.deepEqual([calls.length, calls[0].tools], [1, 0]);
  const asked = JSON.parse(calls[0].prompt); assert.deepEqual([asked.results.length, asked.results[39].number, asked.results[39].title], [40, 40, 'Story 40']);
  assert.ok(calls[0].prompt.length < 100_000 && asked.results[39].text.length > 1_000, 'the first long story does not push out the last');
  const pin = { objectId: 'held-record', expectedRevision: 2, expectedSources: [{ sourceId: 'held-source', version: '1'.repeat(16) }] };
  const withInput = { ...choice, task: 'Read', items: [{ title: 'protected material' }] };
  assert.equal((await call('POST', '/answer', { ...withInput, memorySelection: [pin] })).status, 409, 'a missing authority fails closed');
  assert.equal((await call('POST', '/answer', { ...withInput, memorySelection: [{ objectId: 'held-record' }] })).status, 400);
  assert.equal(calls.length, 1, 'no held evidence was sent');
  const { answerTask } = await import('../src/features/automation/server/flowAnswers');
  let permitted = true, attempts = 0;
  const selected = { ...withInput, memorySelection: [pin] };
  const delayed = { ...models, status: async () => { permitted = false; return models.status(); } };
  await assert.rejects(answerTask(delayed, selected, new AbortController().signal, () => permitted), /sources changed/);
  assert.equal(calls.length, 1, 'recheck after model discovery precedes every send');
  const disappearing = { ...models, engine: () => ({ run: async (request: any) => {
    attempts++; assert.doesNotMatch(request.prompt, /held-record|held-source/); permitted = false; return 'blocked';
  } }) };
  permitted = true;
  await assert.rejects(answerTask(disappearing, selected, new AbortController().signal, () => permitted), /sources changed/);
  assert.equal(attempts, 1, 'a revoked answer is withheld before it can enter a subsequent step');
  reply = ''; assert.match((await call('POST', '/answer', { ...choice, task: 'x', items: [{ title: 'a' }] })).body.error, /empty answer/);
  assert.equal((await call('POST', '/answer', { ...choice, task: '', items: [] })).status, 400);
  assert.equal((await call('POST', '/answer', { ...choice, model: 'not-here', task: 'x', items: [{ title: 'a' }] })).status, 409);

  // --- "Draft with a model": only known steps and settings come through, and nothing is switched on. ----------------------
  reply = '```json\n{"name":"Morning","when":{"kind":"daily","at":"08:00","days":[1,2]},"steps":[{"kind":"find-news","settings":{"words":"lithium","count":999,"bad":"x"}},{"kind":"send-email"},{"kind":"read-memory","settings":{"words":"lithium","record":"someone-else"}},{"kind":"report"}],"on":true,"allowModelAlone":true}\n```';
  const draft: Flow = flowFromModelDraft((await call('POST', '/draft', { ...choice, goal: 'Lithium news each morning' })).body.draft);
  assert.deepEqual([draft.name, draft.when, draft.on, draft.allowModelAlone, draft.steps.map(step => step.kind)], ['Morning', { kind: 'daily', at: '08:00', days: [1, 2] }, false, null, ['find-news', 'read-memory', 'report']]);
  assert.equal(draft.steps[0].settings.words, 'lithium'); assert.ok(!('bad' in draft.steps[0].settings)); assert.ok(Number(draft.steps[0].settings.count) <= 40); assert.ok(!draft.steps[1].settings.record);
  assert.throws(() => flowFromModelDraft({ steps: [{ kind: 'send-email' }] }), /did not give steps/); assert.throws(() => flowFromModelDraft(null), /did not give steps/);
  reply = 'I cannot do that.'; assert.equal((await call('POST', '/draft', { ...choice, goal: 'x' })).status, 502);

  // --- A window that stops waiting stops the work on the server. ------------------------------------------------------------
  hang = true; console.error = () => {};
  const leave = async (url: string, body: unknown, seen: () => boolean, gone: () => boolean) => { const stop = new AbortController(), waiting = call('POST', url, body, { signal: stop.signal }).catch(error => error.name); await until(seen); stop.abort(); assert.equal(await waiting, 'AbortError'); await until(gone); };
  calls = [];
  await leave('/answer', { ...choice, task: 'x', items: [{ title: 'a' }] }, () => calls.length === 1, () => modelStopped === 1);
  assert.equal((await call('POST', '/preview', { kind: 'unknown' })).status, 400);
  guards.length = 0;
  await leave('/preview', { read: 'news', words: 'ports', hours: 72, limit: 5 }, () => guards.length === 1, () => previewStopped === 1);
} finally {
  console.error = quiet; server.close(); server.closeAllConnections(); db.close();
  rmSync(directory, { recursive: true, force: true });
}
console.log('flowRoutes: ok');
