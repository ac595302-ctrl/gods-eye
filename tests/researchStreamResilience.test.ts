import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createResearchClient } from '../src/features/ask-ai/ui/research/researchClient';
import { RESEARCH_STREAM_IDLE_MS, ResearchStreamInterruptedError } from '../src/features/ask-ai/ui/research/researchStreamIdle';
import { ResearchService, ResearchError } from '../src/features/ask-ai/server/research/researchService';
import type { ResearchEngine, ResearchEvent, ResearchRunRequest } from '../src/shared/externalResearch';
import type { ResearchDiscoveryStatus } from '../src/shared/researchDiscovery';

const request: ResearchRunRequest & { selectedIds: string[] } = { requestKey: 'fixture-interrupted-01', engine: 'codex',
  model: 'fixture', question: 'Fixture only', selectedIds: [], scope: { providers: [],
    dateFrom: '2026-10-01', dateTo: '2026-10-01', allowExternalProcessing: true } };
const done = { type: 'completed', runId: 'fixture', state: 'completed', answer: 'Verified.' } as const;
const line = (event: unknown) => JSON.stringify(event) + '\n';
const bytes = (value: string) => new TextEncoder().encode(value);
const flush = () => new Promise(resolve => setImmediate(resolve));
const status = (): ResearchDiscoveryStatus => ({ id: 'codex', installed: true, authenticated: true,
  catalogIdentity: 'a'.repeat(64), health: 'healthy', models: [{ id: 'fixture', name: 'Fixture', efforts: [] }] });
const scope = () => ({ gmail: { granted: false, labelIds: [] as string[] }, x: { granted: false } });

for (const surface of ['run', 'runFeed'] as const) {
  test(`${surface}: valid finite heartbeats bypass the control-event cap without becoming output or completion`, async () => {
    let calls = 0;
    const heartbeats = Array.from({ length: 1024 }, (_, at) => line({ type: 'heartbeat', at })).join('');
    const body = line({ type: 'started', runId: 'fixture' }) + heartbeats
      + line({ type: 'heartbeat', at: 'invalid' }) + line({ type: 'delta', text: 'Partial 🌍' }) + line(done);
    const client = createResearchClient((async () => { calls++; return new Response(body); }) as typeof fetch);
    const events: ResearchEvent[] = [];
    await client[surface]!(request, new AbortController().signal, event => events.push(event));
    assert.equal(calls, 1); assert.equal(events.filter(event => event.type === 'heartbeat').length, 1024);
    assert.equal(events.filter(event => event.type === 'delta').map(event => event.text).join(''), 'Partial 🌍');
    assert.equal(events.at(-1)?.type, 'completed');
  });

  test(`${surface}: idle body read interrupts once, preserves partial output and does not await a stuck source cancel`, async () => {
    let calls = 0, cancelled = 0;
    const client = createResearchClient((async () => { calls++; return new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(bytes(line({ type: 'started', runId: 'fixture' }) + line({ type: 'delta', text: 'Exact partial 🌍' }))); },
      cancel() { cancelled++; return new Promise(() => {}); },
    })); }) as typeof fetch, { streamIdleTimeoutMs: 25 });
    const events: ResearchEvent[] = [];
    await assert.rejects(client[surface]!(request, new AbortController().signal, event => events.push(event)),
      error => error instanceof ResearchStreamInterruptedError && error.reason === 'idle'
        && /stopped answering/.test(error.message) && /not complete/.test(error.message));
    assert.equal(calls, 1); assert.equal(cancelled, 1);
    assert.equal(events.filter(event => event.type === 'delta').map(event => event.text).join(''), 'Exact partial 🌍');
    assert.equal(events.some(event => event.type === 'completed'), false);
  });

  test(`${surface}: EOF emits any complete trailing event then rejects incomplete output, without a synthetic terminal`, async () => {
    const client = createResearchClient((async () => new Response(line({ type: 'delta', text: 'First ' })
      + JSON.stringify({ type: 'delta', text: 'last 🌍' }))) as typeof fetch);
    const events: ResearchEvent[] = [];
    await assert.rejects(client[surface]!(request, new AbortController().signal, event => events.push(event)),
      error => error instanceof ResearchStreamInterruptedError && error.reason === 'eof');
    assert.deepEqual(events, [{ type: 'delta', text: 'First ' }, { type: 'delta', text: 'last 🌍' }]);
  });
}

test('15-second fragmented keepalives allow thinking longer than the default 90-second idle gap', async t => {
  assert.equal(RESEARCH_STREAM_IDLE_MS, 90_000);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let source!: ReadableStreamDefaultController<Uint8Array>;
  let cancelled = 0;
  const client = createResearchClient((async () => new Response(new ReadableStream<Uint8Array>({
    start(controller) { source = controller; controller.enqueue(bytes(line({ type: 'started', runId: 'fixture' }))); },
    cancel() { cancelled++; },
  }))) as typeof fetch);
  const events: ResearchEvent[] = [];
  const running = client.run(request, new AbortController().signal, event => events.push(event));
  await flush();
  for (let at = 15_000; at <= 120_000; at += 15_000) {
    t.mock.timers.tick(15_000);
    const beat = bytes(line({ type: 'heartbeat', at }));
    source.enqueue(beat.slice(0, 7)); await flush();
    source.enqueue(beat.slice(7)); await flush();
  }
  source.enqueue(bytes(line(done))); await running;
  assert.equal(events.filter(event => event.type === 'heartbeat').length, 8);
  assert.equal(events.at(-1)?.type, 'completed'); assert.equal(cancelled, 1);
  t.mock.timers.tick(RESEARCH_STREAM_IDLE_MS * 2); await flush();
  assert.equal(events.length, 10, 'cleared watchdogs cannot emit late failure or completion');
});

test('malformed heartbeat floods still consume control budget and valid heartbeat floods retain the wire-byte cap', async () => {
  for (const at of [null, '123', undefined]) {
    const body = line({ type: 'heartbeat', at }).repeat(513) + line(done);
    const client = createResearchClient((async () => new Response(body)) as typeof fetch);
    await assert.rejects(client.run(request, new AbortController().signal, () => {}), /control-event limit/);
  }
  for (const value of ['1e999', '-1e999']) {
    const client = createResearchClient((async () => new Response(`{"type":"heartbeat","at":${value}}\n`.repeat(513))) as typeof fetch);
    await assert.rejects(client.run(request, new AbortController().signal, () => {}), /control-event limit/);
  }
  const body = line({ type: 'heartbeat', at: 0, padding: 'x'.repeat(8192) }).repeat(513);
  const client = createResearchClient((async () => new Response(body)) as typeof fetch);
  await assert.rejects(client.run(request, new AbortController().signal, () => {}), /stream exceeded its size limit/);
});

test('a run of more than an hour keeps its progress messages, and a storm of them still stops', async t => {
  let clock = 0; const runId = 'e1ba7abc-6b30-48c8-95c8-3b7a2a43b942'; t.mock.method(performance, 'now', () => clock);
  const progress = (elapsedMs: number) => line({ type: 'progress', progress: { runId, phase: 'searching', elapsedMs, lastActivity: 'Started: Search', quietMs: 0 } });
  let sent = 0;
  const client = createResearchClient((async () => new Response(new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(bytes(line({ type: 'started', runId }))); },
    pull(controller) { clock += 3_000; sent++; controller.enqueue(bytes(sent > 1_300 ? line(done) : progress(clock))); if (sent > 1_300) controller.close(); },
  }, { highWaterMark: 0 }))) as typeof fetch);
  const events: ResearchEvent[] = [];
  await client.run(request, new AbortController().signal, event => events.push(event));
  assert.equal(events.filter(event => event.type === 'progress').length, 1_300, '65 minutes, one message every 3 seconds');
  assert.equal(events.at(-1)?.type, 'completed');
  const storm = createResearchClient((async () => new Response(line({ type: 'started', runId }) + progress(1).repeat(600))) as typeof fetch);
  await assert.rejects(storm.run(request, new AbortController().signal, () => {}), /control-event limit/);
});

test('transport failure keeps emitted text, redacts transport detail and never replays the request', async () => {
  let source!: ReadableStreamDefaultController<Uint8Array>; let calls = 0;
  const client = createResearchClient((async () => { calls++; return new Response(new ReadableStream<Uint8Array>({
    start(controller) { source = controller; controller.enqueue(bytes(line({ type: 'delta', text: 'Keep this' }))); },
  })); }) as typeof fetch);
  const events: ResearchEvent[] = [];
  const work = client.run(request, new AbortController().signal, event => events.push(event));
  const rejected = assert.rejects(work, error => error instanceof ResearchStreamInterruptedError
    && error.reason === 'transport' && !error.message.includes('private-token'));
  await flush(); source.error(new Error('private-token https://private.example.invalid/query')); await rejected;
  assert.equal(calls, 1); assert.deepEqual(events, [{ type: 'delta', text: 'Keep this' }]);
});

test('caller cancellation remains an abort, settles despite a stuck source cancel and never becomes completion', async () => {
  let cancelled = 0;
  const client = createResearchClient((async () => new Response(new ReadableStream<Uint8Array>({
    cancel() { cancelled++; return new Promise(() => {}); },
  }))) as typeof fetch);
  const controller = new AbortController();
  const work = client.run(request, controller.signal, () => { throw Error('No event expected'); });
  const rejected = assert.rejects(work, { name: 'AbortError' }); await flush(); controller.abort(); await rejected;
  assert.equal(cancelled, 1);
});

test('empty transport chunks do not perpetually renew the idle deadline', async () => {
  let cancelled = false, emptyChunks = 0;
  const client = createResearchClient((async () => new Response(new ReadableStream<Uint8Array>({
    async pull(controller) {
      await new Promise(resolve => setTimeout(resolve, 4));
      if (!cancelled) { emptyChunks++; controller.enqueue(new Uint8Array(0)); }
    }, cancel() { cancelled = true; },
  }))) as typeof fetch, { streamIdleTimeoutMs: 25 });
  await assert.rejects(client.run(request, new AbortController().signal, () => {}),
    error => error instanceof ResearchStreamInterruptedError && error.reason === 'idle');
  assert.equal(cancelled, true); assert.ok(emptyChunks > 0);
});

test('503 on a research POST is not a read retry and does not reexecute an operation', async () => {
  let calls = 0;
  const client = createResearchClient((async () => { calls++; return Response.json({ error: 'Fixture failure' }, { status: 503 }); }) as typeof fetch);
  await assert.rejects(client.run(request, new AbortController().signal, () => {}), /Fixture failure/);
  assert.equal(calls, 1);
});

test('scope grants stay freshly validated independently of a degraded catalog', async () => {
  let degraded = false;
  const client = createResearchClient((async () => Response.json({ engines: [degraded ? { ...status(), models: [],
    health: 'unavailable', displayOnly: true, errorCode: 'discovery_denied' } : status()],
    scope: { ...scope(), x: { granted: !degraded } } })) as typeof fetch);
  await client.getEngines(); assert.equal(client.peekEngines?.()?.scope.x.granted, true);
  degraded = true; await assert.rejects(client.getEngines(undefined, true));
  assert.equal(client.peekEngines?.()?.scopeFresh, true);
  assert.equal(client.peekEngines?.()?.scope.x.granted, false, 'fresh grant revocation is independent of metadata health');
  assert.equal(client.peekEngines?.()?.engines[0].displayOnly, true);
  assert.equal(client.peekEngines?.()?.engines[0].models[0].id, 'fixture');
});

for (const operation of ['run', 'compact'] as const) test(`${operation}: grants revoked during native preflight block execution even with unchanged policy binding`, async () => {
  let granted = true, revoke = false, executed = 0;
  const engine: ResearchEngine = { id: 'codex', login: async () => ({ status: 'unsupported' }), dispose: async () => {},
    status: async () => { if (revoke) granted = false; return status(); },
    run: async () => { executed++; return 'Must not execute'; }, compact: async () => { executed++; } };
  const service = new ResearchService({ engines: [engine], scope: () => ({ ...scope(), x: { granted } }),
    policyBinding: () => 'unchanged-fixture-binding', invoke: async () => { throw Error('No accounts'); } });
  try {
    await service.status(undefined, 'codex'); revoke = true;
    const input = { ...request, selectedIds: undefined, scope: { ...request.scope, providers: ['x'] } };
    delete input.selectedIds;
    if (operation === 'run') {
      const events: ResearchEvent[] = [];
      await service.run(input, event => events.push(event), new AbortController().signal);
      assert.ok(events.some(event => event.type === 'completed' && event.state === 'failed' && /current provider reads/.test(event.error || '')));
    } else {
      await assert.rejects(service.compact(input, () => ({ key: 'fixture', threadId: 'fixture', onThreadId: () => {} }),
        new AbortController().signal), error => error instanceof ResearchError && error.code === 'not_granted');
    }
    assert.equal(executed, 0);
  } finally { await service.dispose(); }
});
