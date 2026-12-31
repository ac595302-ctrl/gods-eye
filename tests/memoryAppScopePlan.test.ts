import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { objectIdsInSourceScopeSql } from '../src/platform/memory/server/memoryProvenanceSql';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-app-scope-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const store = new IntelRuntimeStore(path.join(root, 'workspace.sqlite'));
try {
  const db = (store as any).db;
  const layers = 'world-map-layers';
  const add = (id: string, sourceApp: string) => {
    const { source } = store.ingestWorldMemoryPacket({
      id, title: id, sourceApp, sourceKind: 'app_data', text: 'Fixture ' + id, sensitivity: 'public',
    }, { materializeCanonical: false });
    const item = store.upsertWorldMemoryObject({
      id, kind: 'evidence', subtype: 'fixture', displayLabel: id, sensitivity: 'public', reviewStatus: 'verified',
    }, { sourceId: source.id, role: 'supported_by' });
    return { id: item.id, source: source.id };
  };
  const kept = add('layer-a', layers), withdrawn = add('layer-b', layers);
  db.transaction(() => {
    for (let i = 0; i < 120; i++) add('unrelated-' + i, 'global-feed');
    db.prepare('UPDATE intel_world_memory_sources SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), withdrawn.source);
  })();
  // Reproduce the skew that made SQLite walk the source table on the first map load.
  db.exec('ANALYZE');
  for (const filter of [{ apps: [layers] }, { app: layers }]) {
    for (const probe of [undefined, 51]) {
      const params: unknown[] = [];
      const sql = objectIdsInSourceScopeSql(filter, undefined, params, probe);
      const plan = db.prepare('EXPLAIN QUERY PLAN ' + sql).all(...params) as { detail: string }[];
      const accesses = plan.filter(row => /^(SEARCH|SCAN) s\b/.test(row.detail));
      assert.ok(accesses.length > 0 && accesses.every(row => /^SEARCH s .*\(source_app=\?/.test(row.detail)),
        'Both the membership probe and the full page should seek by source_app. ' + JSON.stringify(accesses));
      assert.deepEqual(db.prepare(sql).all(...params), [{ object_id: kept.id }]);
    }
  }
  const list = (apps: string[]) => store.listWorldMemoryObjects({
    collection: 'all', provenance: { apps }, includeRelations: false, includeTotal: false, limit: 40, policyProfile: 'operator-catalog',
  }).objects.map(item => item.id);
  assert.deepEqual(list([layers]), [kept.id]);
  assert.deepEqual(list([layers, 'missing']), [kept.id]);
  assert.deepEqual(list(['missing']), []);
  assert.deepEqual(list([]), []);
  const hint = /INDEXED BY idx_intel_world_memory_sources_lookup/;
  assert.doesNotMatch(objectIdsInSourceScopeSql({ apps: [layers], sourceId: kept.source }, undefined, []), hint);
  assert.doesNotMatch(objectIdsInSourceScopeSql({ app: layers }, [kept.source], []), hint);
  assert.doesNotMatch(objectIdsInSourceScopeSql({ apps: [layers, 'notes'] }, undefined, []), hint);
} finally {
  store.close();
  fs.rmSync(root, { recursive: true, force: true });
}
