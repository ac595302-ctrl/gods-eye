import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-restored-view-'));
process.env.GODS_EYE_DATA_DIR = root;
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(root, 'memory');
try {
  const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
  const { WorldMemoryReadService } = await import('../src/platform/memory/server/worldMemoryReadService');
  const { captureWorldScene } = await import('../src/features/world-map/ui/worldScenes');
  const { WORLD_VIEWS_FEATURE, worldViewItem } = await import('../src/features/world-map/ui/worldViewsMemory');
  const { planAppMemoryWrite } = await import('../src/platform/memory/adapter/appDataAdapter');
  const { createWorldMemoryIngressEnvelope } = await import('../src/features/unified-memory/runtime/worldMemoryIngressIdentity');
  const store = new IntelRuntimeStore(path.join(root, 'runtime.sqlite'));
  const reads = new WorldMemoryReadService(store);
  try {
    const scene = captureWorldScene('Harbour', { camera: null, layers: {}, cameras: [] }, {
      createdAt: new Date().toISOString(), words: ['Harbour'], area: { north: 23, south: 19, west: -84, east: -76 }, verified: [],
    });
    const write = planAppMemoryWrite(WORLD_VIEWS_FEATURE, worldViewItem(scene));
    assert.equal(write.mode, 'retained');
    const saved = store.retainLibraryCapture(createWorldMemoryIngressEnvelope(write.packet));
    assert.ok('objectId' in saved && saved.objectId);
    const sourceId = write.packet.id;
    const query = { provenance: { sourceId }, limit: 1, includeTotal: false, includeRelations: false, policyProfile: 'operator-catalog' as const };
    const expected = store.listWorldMemoryObjects(query);
    const row = expected.objects[0];
    assert.equal(row.id, saved.objectId);
    const payloadNamespace = row.metadata.payloadNamespace;
    assert.ok(typeof payloadNamespace === 'string' && payloadNamespace);
    const record = { sourceId, id: row.id, payloadNamespace };
    const body = store.readMemoryRecord(record);
    assert.ok(body?.sourceDataAvailable);

    // Inspect admission synchronously before either real SQLite worker replies.
    type Lane = { active?: { operation: string; query: unknown }; worker?: unknown; jobs: unknown[] };
    const { short, feed, long, graphs, vectors } = reads as unknown as Record<string, Lane>;
    const busy = reads.articlePlaces([]);
    const exact = reads.catalog(query, undefined, 'restored-view');
    const ordinary = reads.catalog(query);
    const dispatch = [short.active?.operation, feed.active?.operation, short.jobs.length, feed.active?.query];
    const [, restored, normal] = await Promise.all([busy, exact, ordinary]);
    assert.deepEqual(dispatch, ['articlePlaces', 'catalog', 1, query]);
    assert.deepEqual(restored, expected);
    assert.deepEqual(normal, expected);

    const again = reads.articlePlaces([]);
    const detail = reads.record(record, undefined, 'restored-view');
    const borrowed = feed.active?.operation;
    assert.deepEqual((await Promise.all([again, detail]))[1], body);
    assert.equal(borrowed, 'record');
    const release = reads.record(record, undefined, 'restored-view');
    const preferred = short.active?.operation;
    assert.deepEqual(await release, body);
    assert.equal(preferred, 'record', 'use the normal reader again when available');

    const held = reads.articlePlaces([]);
    const feedHeld = reads.feedReferences([]);
    const stop = new AbortController();
    const queued = reads.catalog(query, stop.signal, 'restored-view');
    const queuedCount = short.jobs.length;
    stop.abort();
    await assert.rejects(queued, { name: 'AbortError' });
    await Promise.all([held, feedHeld]);
    assert.equal(queuedCount, 1, 'wait normally if the short and feed readers are busy');
    assert.equal(short.jobs.length, 0);
    for (const lane of [long, graphs, vectors]) assert.equal(lane.worker, undefined);
    // No new reader when an existing scan reader is already idle.
    reads.trim();
    assert.equal(long.worker, undefined);
    await reads.status();
    const reused = long.worker;
    const occupying = reads.articlePlaces([]);
    const reuse = reads.catalog(query, undefined, 'restored-view');
    const placement = [long.active?.operation, long.worker === reused, feed.worker];
    assert.deepEqual((await Promise.all([occupying, reuse]))[1], expected);
    assert.deepEqual(placement, ['catalog', true, undefined]);
    const missing = { ...record, sourceId: sourceId + '-missing' };
    const next = reads.articlePlaces([]);
    const unbound = reads.record(missing, undefined, 'restored-view');
    assert.ok(!(await Promise.all([next, unbound]))[1]?.sourceDataAvailable);
    reads.close();
    await assert.rejects(reads.catalog(query, undefined, 'restored-view'), /closed/);
  } finally {
    reads.close();
    store.close();
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
