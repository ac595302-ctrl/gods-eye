import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 24 Dec 2026, the review on a large store: places where the app waited longer when Memory was larger.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-steady-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { createWorldMemoryGraphEdgePage } = await import('../src/platform/memory/server/worldMemoryGraphV2');
const { timedWindow } = await import('../src/platform/memory/server/storage/timedWindow');

const window = timedWindow(25, 5_000);
assert.equal(window.rows, 100, 'starts small');
for (let i = 0; i < 10; i++) window.took(1);
assert.equal(window.rows, 5_000, 'grows while a step is quick, up to its limit');
window.took(20); assert.equal(window.rows, 5_000, 'a step near the wanted time keeps the size');
window.took(1_000); assert.equal(window.rows, 500, 'one slow step makes the next a tenth');
for (let i = 0; i < 10; i++) window.took(1_000);
assert.equal(window.rows, 25, 'never below its least');

const store = new IntelRuntimeStore(path.join(root, 'workspace.sqlite'));
try {
  const db = (store as any).db, names = new Set((db.prepare("SELECT name FROM sqlite_schema WHERE type='index'").all() as Array<{ name: string }>).map(row => row.name));
  for (const name of ['idx_wm_relations_causal']) assert.ok(names.has(name), 'the review indexes exist when the store opens, not at the first list');

  // Twelve articles on one map; every one mentions the same country, and so do 1,500 others that are not on it.
  const object = (id: string, kind: 'evidence' | 'entity') => store.upsertWorldMemoryObject({ id, kind, displayLabel: 'Synthetic ' + id, reviewStatus: 'verified' } as any, { sourceId: 's' } as any);
  db.prepare(`INSERT INTO intel_world_memory_sources(id,title,source_app,source_kind,scope_key,sensitivity,encryption_state,content_hash,created_at,updated_at) VALUES('s','Synthetic','test','fixture','audit','internal','plaintext','h','2026-01-01','2026-01-01')`).run();
  const link = (from: string, to: string) => store.upsertWorldMemoryRelation({ id: `${from}>${to}`, sourceObjectId: from, targetObjectId: to, relationType: 'mentions', status: 'verified', confidence: 1, evidence: [{ text: 'Synthetic' }] } as any);
  object('country', 'entity'); object('person', 'entity');
  const articles = Array.from({ length: 12 }, (_, i) => `a${i}`);
  for (const id of articles) { object(id, 'evidence'); link(id, 'country'); }
  link('a3', 'person'); link('person', 'country'); link('country', 'a5');
  db.transaction(() => { for (let i = 0; i < 1_500; i++) { object('other' + i, 'evidence'); link('other' + i, 'country'); } })();

  const read = (objectIds: string[], within?: { side: 'from' | 'to'; ids: string[] }) => {
    const ids: string[] = []; let after: { updatedAt: string; id: string } | undefined, pages = 0;
    do { const page = createWorldMemoryGraphEdgePage(store, { objectIds, within, graphRevision: 0, after }); ids.push(...page.edges.map(edge => edge.id)); after = page.next; pages++; } while (after);
    return { ids, pages };
  };
  const loaded = ['country', 'person', ...articles], set = new Set(loaded);
  const between = (ids: string[]) => [...new Set(ids)].filter(id => id.split('>').every(end => set.has(end))).sort();
  const whole = read(loaded), wanted = between(whole.ids);
  assert.equal(wanted.length, 15); assert.ok(whole.pages > 3, 'the whole read pages through every report of the country');
  const near = read(loaded, { side: 'from', ids: loaded });
  assert.equal(near.pages, 1); assert.deepEqual([...near.ids].sort(), wanted, 'one page holds exactly the connections between loaded records');
  // A map that grows: the new records' own connections, and those the earlier records have to them.
  for (const cut of [2, 7]) {
    const earlier = loaded.slice(cut), added = loaded.slice(0, cut);
    const ids = [...read(earlier, { side: 'from', ids: earlier }).ids, ...read(added, { side: 'from', ids: loaded }).ids, ...read(added, { side: 'to', ids: earlier }).ids];
    assert.deepEqual(between(ids), wanted, 'nothing is missing after an addition'); assert.ok(ids.every(id => wanted.includes(id)), 'and nothing else is read');
  }
  const few = Array.from({ length: 40 }, (_, i) => 'other' + i);
  assert.equal(read(['country'], { side: 'to', ids: few }).ids.length, 40, 'a country with many reports is read from the side of the records on the map');
  assert.deepEqual(read([], { side: 'from', ids: loaded }).ids, []); assert.deepEqual(read(['a0'], { side: 'from', ids: [] }).ids, []);
  // The filters of the whole read still apply.
  db.prepare("UPDATE intel_world_memory_objects SET deleted_at='2026-12-24' WHERE id='person'").run();
  assert.ok(!read(loaded, { side: 'from', ids: loaded }).ids.some(id => id.includes('person')), 'a removed record brings no connection');
  console.log('Large store tests passed.');
} finally { store.close(); fs.rmSync(root, { recursive: true, force: true }); }
