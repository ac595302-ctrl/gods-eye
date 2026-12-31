import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The Library's keyword ('contains') search took 16.8 s in the app and 12.9-19 s cold on a clone of the operator store
// (25 Nov 2026): it walked every live record newest-first and ran each one's admission and source checks before the
// keyword. A selective keyword now drives the read by record id through a covering keyword index (migration 66).
// Results must be exactly what the keyword filter gives, newest first: label, description, alias and mid-word matches.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-keyword-scope-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const store = new IntelRuntimeStore(path.join(root, 'store.sqlite'));
try {
  const db = (store as any).db;
  const made: Array<{ id: string; label: string }> = [];
  const add = (id: string, label: string, extra: Record<string, unknown> = {}) => {
    const object = store.upsertWorldMemoryObject({ id, kind: 'entity', displayLabel: label, reviewStatus: 'verified', ...extra } as any);
    made.push({ id: object.id, label });
    return object;
  };
  for (let index = 0; index < 40; index++) add(`noise-${index}`, `Unrelated record ${index}`);
  add('label-match', 'SPHEREx survey');
  add('description-match', 'Infrared telescope', { description: 'The SPHEREx mission maps the sky.' });
  add('alias-match', 'All-sky spectral survey', { aliases: ['spherex observatory'] });
  add('midword-match', 'Megaspherexplorer project');
  // Updated times give a known newest-first order.
  const stamp = (id: string, at: string) => db.prepare('UPDATE intel_world_memory_objects SET updated_at=? WHERE id=?').run(at, id);
  stamp('label-match', '2026-11-25T04:00:00.000Z'); stamp('description-match', '2026-11-25T03:00:00.000Z');
  stamp('alias-match', '2026-11-25T02:00:00.000Z'); stamp('midword-match', '2026-11-25T01:00:00.000Z');
  assert.ok(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='idx_wm_objects_search_text'").get(), 'migration 66 created the covering keyword index');

  const statements: string[] = [];
  const prepare = db.prepare.bind(db);
  db.prepare = (sql: string) => { statements.push(sql); return prepare(sql); };
  const read = (query: string, collection = 'all') => (store.listWorldMemoryObjects({ query, collection, limit: 50, offset: 0, includeRelations: false, includeTotal: false, policyProfile: 'operator-catalog' } as any) as any).objects.map((object: any) => object.id);
  assert.deepEqual(read('SPHEREx'), ['label-match', 'description-match', 'alias-match', 'midword-match'], 'label, description, alias and mid-word matches, newest first');
  assert.ok(statements.some((sql) => /INDEXED BY idx_wm_objects_search_text/.test(sql)), 'the selective keyword reads through the covering index');
  assert.ok(statements.some((sql) => /INDEXED BY sqlite_autoindex_intel_world_memory_objects_1/.test(sql) && /o\.id IN \(SELECT k\.id/.test(sql)), 'the page is driven by the matching ids');
  assert.deepEqual(read('spherex survey'), ['label-match', 'alias-match'], 'every token must match, each in any searched column, as before');
  assert.deepEqual(read('nothing-like-this'), [], 'no match, no rows');
  db.prepare = prepare;
  // Withdrawn records stay out (the index is for live rows; the page keeps its own live filter).
  db.prepare("UPDATE intel_world_memory_objects SET deleted_at='2026-11-25T05:00:00.000Z' WHERE id='alias-match'").run();
  assert.deepEqual(read('SPHEREx'), ['label-match', 'description-match', 'midword-match']);
  store.close();
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
console.log('Catalog keyword scope: selective keywords read by id through the covering index, with the same results and order.');
