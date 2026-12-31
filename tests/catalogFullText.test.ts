import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { catalogFullTextQuery } from '../src/platform/memory/server/catalog/readCatalog';

/** Catalog keyword search with full-text candidates (27 Nov 2026): a one-page read without totals takes its candidates
 * from the records' full-text index and returns the same records as the full read; an identifier or a fragment inside
 * a word falls back to the full read. A read with a total counts whole-word matches on every page (owner decision,
 * 27 Nov 2026), and keeps the substring search for identifiers. Isolated
 * store, made-up records. No network, no model. */

assert.equal(catalogFullTextQuery('Texas county'), '"texas"* AND "county"*');
assert.equal(catalogFullTextQuery('Kyiv'), '"kyiv"*');
assert.equal(catalogFullTextQuery('US'), null, 'two letters keep the prefix LIKE');
assert.equal(catalogFullTextQuery('text:texas'), null, 'explicit modes keep their own search');
assert.equal(catalogFullTextQuery('wmobj_abc'), '"wmobj"* AND "abc"*');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-catalog-fts-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const store = new IntelRuntimeStore(path.join(root, 'memory.sqlite')) as any;
try {
  for (let index = 0; index < 30; index++) store.upsertWorldMemoryObject({ canonicalKey: `test:county:${index}`, kind: 'location', subtype: 'district', displayLabel: `County ${index}`,
    description: `County ${index}: a second-level administrative division in Texas, United States.`, sensitivity: 'public' });
  store.upsertWorldMemoryObject({ canonicalKey: 'test:kaustinen', kind: 'location', subtype: 'district', displayLabel: 'Kaustinen', sensitivity: 'public' });
  store.upsertWorldMemoryObject({ canonicalKey: 'test:texas', kind: 'location', subtype: 'region', displayLabel: 'Texas', identifiers: { wikidata: 'Q1439' }, sensitivity: 'public' });
  const read = (query: string, includeTotal: boolean) => (store.listWorldMemoryObjects({ query, includeTotal, limit: 8 }).objects as any[]).map(object => object.displayLabel);
  assert.deepEqual(read('Texas county', false), read('Texas county', true), 'the full-text page returns the full read\'s records in its order');
  assert.equal(read('Texas county', false).length, 8);
  assert.deepEqual(read('Q1439', false), ['Texas'], 'an identifier is found through the full read');
  assert.deepEqual(read('austin', false), ['Kaustinen'], 'a fragment inside a word is found through the full read');
  // A search by the start of words (23 Dec 2026) never reads every record a second time for a plain word; a short word is
  // tested in the records that the long ones find, an identifier and a script without spaces keep the full read.
  const statements: string[] = [], starts = (query: string) => { statements.length = 0; const prepare = store.db.prepare; store.db.prepare = function (sql: string) { statements.push(sql); return prepare.call(this, sql); };
    try { return (store.listWorldMemoryObjects({ query, includeTotal: false, wordStarts: true, limit: 8 }).objects as any[]).map(object => object.displayLabel); } finally { store.db.prepare = prepare; } };
  const full = () => statements.filter(sql => /FROM intel_world_memory_objects o/.test(sql) && !/_fts MATCH/.test(sql)).length;
  assert.deepEqual([starts('austin'), full()], [[], 0]); assert.deepEqual([starts('Texas'), full()], [read('Texas', false), 0]);
  assert.deepEqual([starts('County 7'), full()], [read('County 7', false), 0], 'the same records as the full read'); assert.deepEqual(starts('Q1439'), ['Texas']);
  // Totals: whole words. "austin" inside "Kaustinen" is found only while no record has the word itself.
  const page = (query: string, offset = 0) => store.listWorldMemoryObjects({ query, includeTotal: true, limit: 8, offset });
  assert.equal(page('Texas county').total, 30);
  assert.deepEqual([...page('Texas county').objects, ...page('Texas county', 8).objects].map((object: any) => object.displayLabel).length, 16, 'pages share one scope');
  assert.deepEqual([page('austin').total, page('austin').objects.length], [0, 0], 'whole words only: "austin" inside "Kaustinen" is not counted');
  assert.deepEqual([store.listWorldMemoryObjects({ query: 'austin', includeTotal: true, limit: 8, collection: 'places' }).total], [0]);
  assert.deepEqual([page('Q1439').total, page('Q1439').objects[0].displayLabel], [1, 'Texas'], 'an identifier keeps the substring search');
  store.upsertWorldMemoryObject({ canonicalKey: 'test:austin', kind: 'location', subtype: 'city', displayLabel: 'Austin', sensitivity: 'public' });
  assert.deepEqual([page('austin').total, page('austin').objects.map((object: any) => object.displayLabel)], [1, ['Austin']], 'whole words: Kaustinen is no longer counted');
  assert.deepEqual(store.listWorldMemoryObjects({ query: 'county texas', includeTotal: true, limit: 50, collection: 'places' }).total, 30, 'the Places tab tests each candidate\'s type: same records');
  console.log('Catalog full text: same records as the full read for word queries; identifiers and fragments fall back; totals count whole words in every tab.');
} finally { store.close(); fs.rmSync(root, { recursive: true, force: true }); }
