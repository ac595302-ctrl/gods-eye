import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  MEMORY_ADAPTER_FEATURES,
  defaultMemoryAdapterConfig,
  memoryAdapterCounts,
  memoryAdapterFeatureForSource,
  memoryContributionDecision,
  memoryReceiveDecision,
  normalizeMemoryAdapterConfig,
} from '../src/shared/memoryAdapterContracts';
import { MemoryAdapterSettingsStore, memoryAdapterIngestGuard, registerMemoryAdapterRoutes } from '../src/platform/memory/server/adapter/memoryAdapterRoutes';
import { planAppMemoryWrite } from '../src/platform/memory/adapter/appDataAdapter';

// One configurable Unified Memory adapter (owner, 20 Nov 2026): each feature contributes and
// receives through one contract; the operator can only narrow it, on both client and server.

// Every client store key and server source app that writes today belongs to exactly one feature.
for (const source of ['notepad-notes', 'files', 'alco-asset-packets', 'stock-desk', 'research', 'world-computed-layers', 'reader-intel', 'automation-artifacts', 'dossier-inbox-42']) {
  assert.ok(memoryAdapterFeatureForSource(source), `${source} maps to an adapter feature`);
}
assert.equal(memoryAdapterFeatureForSource('dossier-inbox-42')?.id, 'intel-search', 'per-run store keys keep their feature');
assert.equal(new Set(MEMORY_ADAPTER_FEATURES.flatMap((feature) => feature.sources)).size, MEMORY_ADAPTER_FEATURES.flatMap((feature) => feature.sources).length, 'no source belongs to two features');

// Normalisation: unknown features dropped, missing ones on, the Library always reads.
const normalized = normalizeMemoryAdapterConfig({ features: { notepad: { contribute: false }, files: { receive: false }, bogus: { contribute: false } } });
assert.equal(normalized.features.notepad.contribute, false);
assert.equal(normalized.features.notepad.receive, true, 'an omitted direction stays on');
assert.equal(normalized.features.files.receive, true, 'the Library cannot stop reading Memory');
assert.equal('bogus' in normalized.features, false);
assert.deepEqual(normalizeMemoryAdapterConfig('not json'), defaultMemoryAdapterConfig());

// Decisions name the feature and the way back.
const blocked = memoryContributionDecision(normalized, 'notepad-notes');
assert.equal(blocked.allowed, false);
assert.match((blocked as { reason: string }).reason, /Notepad.*Settings › Memory/);
assert.equal(memoryContributionDecision(normalized, 'files').allowed, true);
assert.equal(memoryContributionDecision(normalized, 'unknown-producer').allowed, true, 'unmapped producers are not blocked by configuration');
assert.equal(memoryReceiveDecision(normalizeMemoryAdapterConfig({ features: { 'world-map': { receive: false } } }), 'world-map').allowed, false);
assert.equal(memoryReceiveDecision(normalized, 'no-such-feature').allowed, false);

// Counts group by feature and keep unmapped sources visible instead of dropping them.
const counts = memoryAdapterCounts({ 'notepad-notes': 3, files: 5, 'unified-memory': 2, mystery: 7 });
assert.equal(counts.byFeature.notepad, 3);
assert.equal(counts.byFeature.files, 7);
assert.deepEqual(counts.unmapped, { mystery: 7 });

// The client write path respects the cached setting without a network call.
const { loadMemoryAdapterStatus } = await import('../src/platform/memory/adapter/memoryAdapterClient');
const originalFetch = globalThis.fetch;
globalThis.fetch = (async () => new Response(JSON.stringify({ features: MEMORY_ADAPTER_FEATURES, config: normalized, counts: {}, unmappedSources: {} }), { status: 200 })) as typeof fetch;
await loadMemoryAdapterStatus();
globalThis.fetch = originalFetch;
const note = { id: 'n1', type: 'note', content: { title: 'A note', body: 'text' }, timestamp: 1 };
const notePlan = planAppMemoryWrite('notepad-notes', note);
assert.equal(notePlan.mode, 'working-state', 'a switched-off feature keeps its local copy only');
assert.match((notePlan as { reason: string }).reason, /Saving to Memory is off for Notepad/);
assert.equal(planAppMemoryWrite('analytics', { ...note, type: 'chart' }).mode, 'retained', 'other features still retain');

// Server: settings persist, the ingest guard refuses switched-off app data, related reads obey receive.
const dir = mkdtempSync(path.join(tmpdir(), 'memory-adapter-'));
try {
  const settings = new MemoryAdapterSettingsStore(path.join(dir, 'runtime.sqlite'));
  assert.equal(settings.read().features.notepad.contribute, true, 'default is everything on');
  settings.write({ features: { notepad: { contribute: false }, 'world-map': { receive: false } } });
  const reopened = new MemoryAdapterSettingsStore(path.join(dir, 'runtime.sqlite'));
  assert.equal(reopened.read().features.notepad.contribute, false, 'configuration survives a restart');
  assert.ok(reopened.read().updatedAt, 'saves are timestamped');
  reopened.close();

  const app = express();
  app.use(express.json());
  const pass = (_req: express.Request, _res: express.Response, next: express.NextFunction) => next();
  let ingested = 0;
  app.post('/api/world-memory/ingest-v2', pass, memoryAdapterIngestGuard(settings));
  app.post('/api/world-memory/ingest-v2', (_req, res) => { ingested++; res.status(201).json({ ok: true }); });
  registerMemoryAdapterRoutes(app, pass, pass, { settings, sourceCounts: () => ({ 'notepad-notes': 4, files: 9, mystery: 1 }) });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const post = (url: string, body: unknown) => fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const refused = await post('/api/world-memory/ingest-v2', { packet: { sourceKind: 'app_data', sourceApp: 'notepad-notes', id: 'wm_app_data_notepad-notes_n1' } });
    assert.equal(refused.status, 409, 'switched-off contributions are refused on the server');
    assert.equal((await refused.json()).adapter.featureId, 'notepad');
    assert.equal((await post('/api/world-memory/ingest-v2', { packet: { sourceKind: 'app_data', sourceApp: 'analytics', id: 'x' } })).status, 201);
    assert.equal((await post('/api/world-memory/ingest-v2', { packet: { sourceKind: 'news', sourceApp: 'notepad-notes' } })).status, 201, 'only client app data is governed by the adapter guard');
    assert.equal(ingested, 2);

    const status = await (await fetch(base + '/api/memory/adapter')).json();
    assert.equal(status.counts.notepad, 4);
    assert.equal(status.counts.files, 9);
    assert.deepEqual(status.unmappedSources, { mystery: 1 });
    assert.equal(status.features.length, MEMORY_ADAPTER_FEATURES.length);

    const put = await fetch(base + '/api/memory/adapter', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: { features: { notepad: { contribute: true }, 'world-map': { receive: false } } } }) });
    assert.equal((await put.json()).config.features.notepad.contribute, true);

    const readOff = await post('/api/memory/adapter/world-map/related', { query: 'Kyiv' });
    assert.equal(readOff.status, 409, 'reads obey the receive setting');
    assert.equal((await post('/api/memory/adapter/unknown/related', { query: 'x' })).status, 404);
    assert.equal((await post('/api/memory/adapter/notepad/related', {})).status, 400, 'a related read needs a context');
  } finally { server.close(); settings.close(); }
} finally { rmSync(dir, { recursive: true, force: true }); }

// Neural Map's saved constructs and timelapses belong to Neural Map: they count in its Memory popover, and its
// Save to Memory switch governs them (they were unmapped, so the popover said 0 after saves and the switch did not apply).
{
  assert.equal(memoryAdapterFeatureForSource('node-scenes')?.id, 'neural-map');
  assert.equal(memoryAdapterFeatureForSource('neural-map-timelapses')?.id, 'neural-map');
  assert.equal(memoryAdapterFeatureForSource('neural-map-tabs')?.id, 'neural-map', 'map tabs follow the Neural Map switch');
  assert.equal(memoryAdapterCounts({ 'node-scenes': 3, 'neural-map': 1, 'neural-map-timelapses': 2 }).byFeature['neural-map'], 6);
  const base = defaultMemoryAdapterConfig(), off = { ...base, features: { ...base.features, 'neural-map': { ...base.features['neural-map'], contribute: false } } };
  assert.equal(memoryContributionDecision(off, 'node-scenes').allowed, false);
}

console.log('The Unified Memory adapter contract is configurable, narrows only, and is enforced on client and server.');
