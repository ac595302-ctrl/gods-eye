import assert from 'node:assert/strict';
import { ResearchService } from '../src/features/ask-ai/server/research/researchService';
import type { ResearchEngine } from '../src/shared/externalResearch';

// Model discovery is served from a healthy result up to 10 minutes old while one background probe refreshes it
// (23 Nov 2026: opening Intel Search waited 1-6 s whenever the 30 s cache expired). SYNTHETIC engine.
const noScope = () => ({ gmail: { granted: false, labelIds: [] as string[] }, x: { granted: false } });
const realNow = Date.now; let now = 1_000_000; Date.now = () => now;
let calls = 0, fail = false, release: (() => void) | undefined;
const fixture: ResearchEngine = { id: 'codex', status: async () => { calls++; if (release === undefined && calls > 1) await new Promise<void>(resolve => { release = resolve; });
  if (fail) throw Error('probe failed'); return { id: 'codex', installed: true, authenticated: true, models: [{ id: 'm' + calls, name: 'M', efforts: ['low'], defaultEffort: 'low' }] } as any; },
  login: async () => ({ status: 'unsupported' }) as any, run: async () => 'never', dispose: async () => {} };
const service = new ResearchService({ engines: [fixture], scope: noScope, policyBinding: () => 'fixture', invoke: async () => { throw Error('none'); } } as any);
const model = async () => ((await service.status(undefined, 'codex')).engines[0] as any).models[0].id;
try {
  assert.equal(await model(), 'm1'); assert.equal(calls, 1);
  now += 60_000; // past the 30 s fresh window
  const started = realNow(); assert.equal(await model(), 'm1', 'the last healthy catalog is returned at once'); assert.ok(realNow() - started < 50);
  assert.equal(calls, 2, 'one background probe started'); assert.equal(await model(), 'm1'); assert.equal(calls, 2, 'no second probe while one runs');
  release!(); await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(await model(), 'm2', 'the background result replaces the cache');
  // A failed refresh is never served as healthy: the next read waits for a live probe.
  now += 60_000; fail = true; release = () => {}; await model(); await new Promise(resolve => setTimeout(resolve, 5));
  await assert.rejects(service.status(undefined, 'codex'), /discovery failed/);
  // Older than 10 minutes: a live probe, not the stale catalog.
  fail = false; now += 11 * 60_000; const count = calls; assert.equal(await model(), 'm' + (count + 1));
  console.log('researchDiscoveryStale: healthy catalog served at once with one background refresh; failures and old catalogs force a live probe');
} finally { Date.now = realNow; await service.dispose(); }
