import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createResearchClient } from '../src/features/ask-ai/ui/research/researchClient';
import { createCatalogCache, CATALOG_TTL_MS, CATALOG_MAX_BYTES, catalogStorageKey } from '../src/features/ask-ai/ui/research/researchDiscoveryCache';
import { retryAfterMs, retryResearchRead, ResearchReadError } from '../src/features/ask-ai/ui/research/researchReadRecovery';
import { attachResearchDiscoveryRecovery } from '../src/features/ask-ai/ui/research/useResearchDiscoveryRecovery';
import { isResearchEngineValidated, type ResearchDiscoveryStatus } from '../src/shared/researchDiscovery';
import { createCodexResearchEngine, CodexResearchError } from '../src/features/ask-ai/server/research/codexEngine';
import { ResearchService, ResearchError } from '../src/features/ask-ai/server/research/researchService';
import type { ResearchEngine } from '../src/shared/externalResearch';

const noScope = () => ({ gmail: { granted: false, labelIds: [] as string[] }, x: { granted: false } });
const status = (identity = 'a'.repeat(64)): ResearchDiscoveryStatus => ({ id: 'codex', installed: true,
  authenticated: true, health: 'healthy', catalogIdentity: identity,
  models: [{ id: 'selected-fixture', name: 'Fixture', efforts: ['low', 'high'], defaultEffort: 'high' }] });
const payload = (engine = status()) => ({ engines: [engine], engineIds: ['codex', 'opencode'], scope: noScope() });
const memoryStorage = () => {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) || null,
    setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
};
const tick = () => new Promise(resolve => setTimeout(resolve, 10));

test('persisted metadata is schema/identity/TTL/byte bounded and contains no authority or secrets', () => {
  const storage = memoryStorage(); let now = 100;
  const cache = createCatalogCache(storage, () => now);
  cache.write({ ...status(), accountLabel: 'private account', providers: [], token: 'fixture-token',
    models: [{ ...status().models[0], token: 'nested-token' }] } as unknown as ResearchDiscoveryStatus);
  const raw = storage.getItem(catalogStorageKey('codex'))!;
  assert.doesNotMatch(raw, /private account|token|authenticated|installed|granted|providers/);
  assert.deepEqual(cache.read('codex')?.models, status().models);
  assert.equal(isResearchEngineValidated(cache.read('codex')), false);
  assert.equal(cache.read('codex')?.health, 'stale');
  assert.equal(cache.read('codex', 'b'.repeat(64)), null);
  cache.write(status()); now += CATALOG_TTL_MS;
  assert.equal(cache.read('codex'), null);
  cache.write(status()); now--;
  assert.equal(cache.read('codex'), null, 'future timestamps are invalid');
  for (const raw of ['{bad', JSON.stringify({ schema: 2 }), 'x'.repeat(CATALOG_MAX_BYTES + 1)]) {
    storage.setItem(catalogStorageKey('codex'), raw);
    assert.equal(cache.read('codex'), null); assert.equal(storage.values.size, 0);
  }
  cache.write({ ...status(), authenticated: false }); assert.equal(storage.values.size, 0);
  cache.write({ ...status(), catalogIdentity: undefined }); assert.equal(storage.values.size, 0, 'unknown identity cannot persist');
  const unavailable = createCatalogCache({ getItem: () => { throw Error('denied'); }, setItem: () => { throw Error('quota'); }, removeItem: () => { throw Error('denied'); } });
  assert.equal(unavailable.read('codex'), null); unavailable.write(status()); unavailable.clear('codex');
});

test('reload paints display models only; account switch/logout/invalidation cannot revive old catalogs', async () => {
  const storage = memoryStorage(); let current = status(); let calls = 0;
  const fetcher = (async () => { calls++; return Response.json(payload(current)); }) as typeof fetch;
  const first = createResearchClient(fetcher, { storage }); await first.getEngines();
  const client = createResearchClient(fetcher, { storage });
  assert.equal(calls, 1); assert.equal(client.peekEngines()?.scopeFresh, false);
  assert.equal(client.peekEngines()?.scope.gmail.granted, false);
  assert.equal(isResearchEngineValidated(client.peekEngines()?.engines[0]), false);
  current = status('b'.repeat(64)); await client.recoverEngines?.();
  assert.match(storage.getItem(catalogStorageKey('codex'))!, /bbbbbbbb/);
  assert.equal(isResearchEngineValidated(client.peekEngines()?.engines[0]), true);
  current = { ...current, models: [], health: 'unavailable', displayOnly: true, errorCode: 'discovery_denied' };
  await assert.rejects(client.getEngines(undefined, true));
  assert.equal(client.peekEngines()?.engines[0].models[0].id, 'selected-fixture', 'failed forced catalog refresh retains same-account display selection');
  assert.equal(client.peekEngines()?.engines[0].displayOnly, true);
  current = { ...status(), authenticated: false, models: [], catalogIdentity: undefined };
  await client.recoverEngines?.(); assert.equal(storage.values.size, 0);
  assert.equal(client.needsEngineRecovery?.('codex'), false, 'known logout is not a transient network failure');
  let release!: (response: Response) => void;
  const raceClient = createResearchClient((() => new Promise(resolve => { release = resolve; })) as typeof fetch, { storage });
  const work = raceClient.getEngines(); const rejected = assert.rejects(work);
  raceClient.invalidateEngines?.('codex'); release(Response.json(payload())); await rejected; await tick();
  assert.equal(storage.values.size, 0); assert.equal(raceClient.peekEngines()?.engines.length || 0, 0);
});

test('shared transient retries are bounded, ordinary, and preserve flags/selection; denied reads do not retry', async () => {
  let calls = 0; let failing = false; const urls: string[] = [];
  const client = createResearchClient((async (url: string) => {
    calls++; urls.push(url);
    return failing ? Response.json({ error: 'fixture outage' }, { status: 503 }) : Response.json(payload());
  }) as typeof fetch);
  await client.getEngines(); failing = true;
  const start = calls;
  await assert.rejects(Promise.all([client.recoverEngines!(), client.recoverEngines!()]), /fixture outage/);
  assert.equal(calls - start, 3); assert.ok(urls.every(url => !url.includes('refresh')));
  const stale = client.peekEngines()!.engines[0];
  assert.equal(stale.installed, true); assert.equal(stale.authenticated, true);
  assert.equal(stale.models[0].id, 'selected-fixture'); assert.equal(stale.models[0].defaultEffort, 'high');
  assert.equal(isResearchEngineValidated(stale), false);
  let deniedCalls = 0;
  const denied = createResearchClient((async () => { deniedCalls++; return Response.json({ error: 'denied', code: 'permission', requestId: 'fixture-id' }, { status: 403 }); }) as typeof fetch);
  await assert.rejects(denied.getEngines(), error => error instanceof ResearchReadError && error.requestId === 'fixture-id');
  assert.equal(deniedCalls, 1); assert.equal(denied.needsEngineRecovery?.('codex'), false);
});

test('consumer cancellation settles immediately without cancelling the shared owner', async () => {
  let release!: (response: Response) => void; let calls = 0; let ownerSignal: AbortSignal | undefined;
  const client = createResearchClient(((_url, init) => { calls++; ownerSignal = init?.signal as AbortSignal;
    return new Promise(resolve => { release = resolve; }); }) as typeof fetch);
  const controller = new AbortController(); const cancelled = client.getEngines(controller.signal);
  const rejection = assert.rejects(cancelled, { name: 'AbortError' });
  const survivor = client.getEngines(); controller.abort(); await rejection;
  assert.equal(ownerSignal?.aborted, false); release(Response.json(payload()));
  await survivor; assert.equal(calls, 1);
});

test('one deadline includes stalled headers/body; timeout cancels readers and cannot poison the next read', async () => {
  let stalled = true; let cancelled = false;
  const client = createResearchClient((async () => stalled ? new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('{')); }, cancel() { cancelled = true; },
  })) : Response.json(payload())) as typeof fetch, { discoveryTimeoutMs: 20 });
  await assert.rejects(client.getEngines(), /timed out/); assert.equal(cancelled, true);
  stalled = false; await client.recoverEngines!();
  const headers = createResearchClient((() => new Promise(() => {})) as typeof fetch, { discoveryTimeoutMs: 20 });
  await assert.rejects(headers.getEngines(), /timed out/);
});

test('an explicit refresh behind ordinary discovery shares the same aggregate deadline', async () => {
  let release!: (response: Response) => void; const urls: string[] = [];
  const client = createResearchClient(((url: string) => { urls.push(url);
    return new Promise(resolve => { if (urls.length === 1) release = resolve; });
  }) as typeof fetch, { discoveryTimeoutMs: 80 });
  const ordinary = client.getEngines();
  const started = performance.now();
  const forced = client.getEngines(undefined, true); const rejected = assert.rejects(forced, /timed out/);
  await tick(); release(Response.json(payload())); await ordinary; await rejected;
  assert.ok(performance.now() - started < 160, 'queued refresh does not add another complete deadline');
  assert.equal(urls.length, 2); assert.match(urls[1], /refresh=1/);
});

test('Retry-After honors both forms, aggregate budget and cancellation; malformed data/writes are not replayed', async () => {
  assert.equal(retryAfterMs('2'), 2000); assert.equal(retryAfterMs('Thu, 01 Oct 2026 12:00:02 GMT', Date.parse('2026-10-01T12:00:00Z')), 2000);
  let calls = 0;
  await assert.rejects(retryResearchRead(async () => { calls++; throw new ResearchReadError('busy', 429, 60_000); },
    new AbortController().signal, { budgetMs: 20, random: () => 0 }), /busy/);
  assert.equal(calls, 1);
  calls = 0;
  const malformed = createResearchClient((async () => { calls++; return new Response('{bad'); }) as typeof fetch);
  await assert.rejects(malformed.getEngines(), /invalid JSON/); assert.equal(calls, 1);
  calls = 0;
  const writer = createResearchClient((async () => { calls++; return Response.json({ error: 'busy' }, { status: 503 }); }) as typeof fetch);
  await assert.rejects(writer.login('codex'), /busy/); assert.equal(calls, 1);
  const controller = new AbortController(); calls = 0;
  const waiting = retryResearchRead(async () => { calls++; throw new ResearchReadError('busy', 503, 1000); }, controller.signal);
  const rejection = assert.rejects(waiting, { name: 'AbortError' }); await tick(); controller.abort(); await rejection;
  assert.equal(calls, 1);
});

test('online/visible hints probe only failed visible reads, shared across panes; cleanup removes scheduling', async () => {
  const online = new EventTarget(), visibility = new EventTarget(); let visible = false; let fail = true; let calls = 0;
  const client = createResearchClient((async () => { calls++; return fail ? Response.json({ error: 'busy' }, { status: 503, headers: { 'Retry-After': '60' } }) : Response.json(payload()); }) as typeof fetch);
  await assert.rejects(client.getEngines()); fail = false;
  const env = { onlineEvents: online, visibilityEvents: visibility, isVisible: () => visible, delayMs: 1 };
  const dispose = attachResearchDiscoveryRecovery(client, 'codex', env);
  const dispose2 = attachResearchDiscoveryRecovery(client, 'codex', env);
  online.dispatchEvent(new Event('online')); await tick(); assert.equal(calls, 1);
  visible = true; visibility.dispatchEvent(new Event('visibilitychange')); online.dispatchEvent(new Event('online'));
  await tick(); assert.equal(calls, 2);
  online.dispatchEvent(new Event('online')); await tick(); assert.equal(calls, 2, 'healthy reads are not repeated');
  dispose(); dispose2(); dispose2();
  client.invalidateEngines?.('codex'); online.dispatchEvent(new Event('online')); await tick(); assert.equal(calls, 2);
});

test('service fresh status blocks cached metadata execution and recovery does not force invalidation', async () => {
  let calls = 0, invalidations = 0, runs = 0, transient = false;
  const fixture: ResearchEngine = { id: 'codex', status: async () => { calls++; return transient
    ? { ...status(), health: 'unavailable', displayOnly: true } : status(); }, invalidateMetadata: () => { invalidations++; },
    login: async () => ({ status: 'unsupported' }), run: async () => { runs++; return 'never'; }, dispose: async () => {} };
  const service = new ResearchService({ engines: [fixture], scope: noScope, policyBinding: () => 'fixture', invoke: async () => { throw Error('no accounts'); } });
  try {
    await service.status(undefined, 'codex'); assert.equal(calls, 1);
    await service.status(undefined, 'codex'); assert.equal(invalidations, 0);
    transient = true;
    const failed = (await service.status(undefined, 'codex', true)).engines[0] as ResearchDiscoveryStatus;
    assert.equal(failed.health, 'unavailable'); assert.match(failed.requestId || '', /^[a-f0-9-]{36}$/);
    transient = false; await service.status(undefined, 'codex'); assert.equal(calls, 3); assert.equal(invalidations, 1);
    transient = true;
    await assert.rejects(service.compactFeed({ engine: 'codex', model: 'selected-fixture' },
      () => ({ key: 'fixture', threadId: 'fixture', onThreadId: () => {} }), new AbortController().signal), /Sign in/);
    assert.equal(runs, 0, 'successful cached discovery is never execution authority');
  } finally { await service.dispose(); }
});

test('native fixture account switch/logout invalidates warm models; failures do not fabricate auth/install flags', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'research-discovery-fixture-'));
  let email: string | null = 'first@example.invalid'; let fail = false; let denyModels = false; let models = 0; let turns = 0;
  const native = createCodexResearchEngine({ nativeCodexHome: path.join(root, 'native'), tempRoot: root,
    codexPath: process.execPath, processFactory: () => {
      const child = new EventEmitter() as EventEmitter & { kill(): boolean };
      const stdout = new PassThrough(); let buffer = '';
      const stdin = new Writable({ write(chunk, _encoding, callback) {
        buffer += chunk.toString();
        while (buffer.includes('\n')) {
          const at = buffer.indexOf('\n'); const request = JSON.parse(buffer.slice(0, at)); buffer = buffer.slice(at + 1);
          if (request.id === undefined) continue;
          let result: unknown = {};
          if (request.method === 'account/read') result = { account: email === null ? null : { type: 'chatgpt', email } };
          if (request.method === 'model/list') { models++; result = { data: [{ id: 'selected-fixture', displayName: 'Fixture', supportedReasoningEfforts: [] }] }; }
          if (request.method === 'thread/start' || request.method === 'turn/start') turns++;
          stdout.write(JSON.stringify(denyModels && request.method === 'model/list' ? { id: request.id, error: { code: -1, message: 'HTTP 403 forbidden token=DO-NOT-LEAK' } }
            : fail ? { id: request.id, error: { code: -1, message: 'token=DO-NOT-LEAK transient' } }
            : { id: request.id, result }) + '\n');
        }
        callback();
      } });
      child.kill = () => { child.emit('exit', 0); child.emit('close', 0); stdout.end(); return true; };
      return Object.assign(child, { stdin, stdout, stderr: new PassThrough() }) as unknown as ChildProcess;
    } });
  try {
    const first = await native.status() as ResearchDiscoveryStatus;
    await native.status(); assert.equal(models, 1, 'same account retains warm catalog');
    email = 'second@example.invalid'; const second = await native.status() as ResearchDiscoveryStatus;
    assert.notEqual(first.catalogIdentity, second.catalogIdentity); assert.equal(models, 2);
    email = null; const logout = await native.status(); assert.equal(logout.installed, true); assert.equal(logout.authenticated, false);
    email = 'second@example.invalid'; await native.status(); assert.equal(models, 3, 'logout retired native catalog');
    const storage = memoryStorage(); createCatalogCache(storage).write(second);
    email = 'third@example.invalid'; denyModels = true;
    const degraded = await native.status() as ResearchDiscoveryStatus;
    assert.equal(degraded.installed, true); assert.equal(degraded.authenticated, true);
    assert.equal(degraded.errorCode, 'discovery_denied'); assert.equal(degraded.models.length, 0);
    assert.notEqual(degraded.catalogIdentity, second.catalogIdentity);
    let reads = 0;
    const client = createResearchClient((async () => { reads++; return Response.json(payload(degraded)); }) as typeof fetch, { storage });
    await assert.rejects(client.getEngines(), error => error instanceof ResearchReadError && error.status === 403);
    assert.equal(reads, 1); assert.equal(storage.values.size, 0, 'account switch retires prior metadata even if the new catalog is denied');
    assert.equal(client.peekEngines()?.engines[0].models.length, 0);
    denyModels = false;
    fail = true;
    await assert.rejects(native.status(), error => error instanceof CodexResearchError && error.code === 'discovery_transient'
      && !error.message.includes('DO-NOT-LEAK'));
    assert.equal(turns, 0);
  } finally { await native.dispose(); rmSync(root, { recursive: true, force: true }); }
});
