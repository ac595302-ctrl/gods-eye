import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ResearchService, ResearchError } from '../src/features/ask-ai/server/research/researchService';
import { createResearchClient } from '../src/features/ask-ai/ui/research/researchClient';
import type { ResearchEngine, ResearchEngineId, ResearchEngineStatus } from '../src/shared/externalResearch';

const scope = { gmail: { granted: false, labelIds: [] as string[] }, x: { granted: false } };
const status = (id: ResearchEngineId): ResearchEngineStatus => ({ id, installed: true, authenticated: true, models: [{ id: `${id}-model`, name: `${id} model`, efforts: ['low', 'high'] }] });
const engine = (id: ResearchEngineId, discover: ResearchEngine['status']): ResearchEngine => ({ id, status: discover, login: async () => ({ status: 'unsupported' }), run: async () => { throw Error('Discovery cannot run models'); }, dispose: async () => {} });
const options = { scope: () => scope, policyBinding: () => 'fixture', invoke: async () => { throw Error('Discovery cannot read accounts'); } };

test('Codex discovery is lazy, shared, cached, refreshable, and never caches grants', async () => {
  let calls = 0, secondary = 0, release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const service = new ResearchService({ ...options, engines: [
    engine('codex', async () => { calls++; await gate; return status('codex'); }),
    engine('opencode', async () => { secondary++; return new Promise(() => {}); }),
  ] });
  try {
    const closed = new AbortController();
    const abandoned = service.status(closed.signal, 'codex');
    const cancelled = assert.rejects(abandoned, ResearchError);
    const waiting = Array.from({ length: 6 }, () => service.status(undefined, 'codex'));
    closed.abort(); await cancelled; release();
    const snapshots = await Promise.all(waiting);
    assert.equal(calls, 1, 'multiple panes share one native process');
    assert.equal(secondary, 0, 'unselected OpenCode is not even started');
    assert.deepEqual(snapshots[0].engineIds, ['codex', 'opencode']);
    scope.x.granted = true;
    assert.equal((await service.status(undefined, 'codex')).scope.x.granted, true);
    assert.equal(calls, 1);
    await service.status(undefined, 'codex', true); assert.equal(calls, 2);
    service.invalidateDiscovery('codex'); await service.status(undefined, 'codex'); assert.equal(calls, 3);
    await assert.rejects(service.status(undefined, 'unknown'), /Choose Codex or OpenCode/);
  } finally { scope.x.granted = false; await service.dispose(); }
});

test('stalled discovery has a bounded, actionable error and does not poison retries', async () => {
  let stalled = true, aborted = false;
  const service = new ResearchService({ ...options, discoveryTimeoutMs: 25, engines: [engine('codex', async signal => {
    if (!stalled) return status('codex');
    signal?.addEventListener('abort', () => { aborted = true; }, { once: true });
    return new Promise(() => {}); // Even a native adapter ignoring cancellation cannot hold HTTP forever.
  })] });
  try {
    await assert.rejects(service.status(undefined, 'codex'), error => error instanceof ResearchError && error.status === 504 && /Retry discovery/.test(error.message));
    assert.equal(aborted, true);
    stalled = false;
    assert.equal((await service.status(undefined, 'codex')).engines[0].models.length, 1);
  } finally { await service.dispose(); }
});

test('client isolates harnesses, shares warm requests and retains models on failed refresh', async () => {
  const urls: string[] = [];
  let fail = false, release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const client = createResearchClient((async (url: string) => {
    urls.push(url);
    const id = new URL(url, 'http://localhost').searchParams.get('engine') as ResearchEngineId;
    if (id === 'opencode') await gate;
    if (fail) return Response.json({ error: 'Codex model discovery timed out. Retry discovery.' }, { status: 504 });
    return Response.json({ engines: [status(id)], engineIds: ['codex', 'opencode'], scope });
  }) as typeof fetch);
  const changes: string[] = [];
  const unsubscribe = client.subscribeEngines!((_snapshot, id) => changes.push(id));
  await Promise.all([client.getEngines(), client.getEngines()]);
  assert.deepEqual(changes, ['codex'], 'closed/warming panes observe the same resource without being the requester');
  assert.equal(urls.length, 1); assert.match(urls[0], /engine=codex/);
  const other = client.getEngines(undefined, false, 'opencode');
  assert.equal((await client.getEngines()).engines[0].id, 'codex', 'slow OpenCode cannot stall warm Codex');
  release(); await other;
  assert.equal(client.peekEngines?.()?.engines.length, 2);
  fail = true;
  const refreshStart = urls.length;
  await assert.rejects(client.getEngines(undefined, true), /Retry discovery/);
  assert.match(urls[refreshStart], /refresh=1/);
  assert.ok(urls.slice(refreshStart + 1).every(url => !url.includes('refresh=1')), 'transport retries never repeatedly invalidate native metadata');
  assert.equal(client.peekEngines?.()?.engines.find(item => item.id === 'codex')?.models.length, 1);
  fail = false; await client.getEngines(undefined, true);
  unsubscribe();
  const count = changes.length;
  await client.getEngines(undefined, true);
  assert.equal(changes.length, count, 'unmounted panes unsubscribe');
});
