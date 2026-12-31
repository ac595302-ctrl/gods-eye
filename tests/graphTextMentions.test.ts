import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A map opened around a person also shows the records that name them in their text (23 Nov 2026: "Jensen Huang"
// matched 327 library articles, but his map showed two nodes). SYNTHETIC store. The text matches are labelled,
// unreviewed and never persisted; a record that only shares a first name is not included.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-text-mentions-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const [{IntelRuntimeStore},{createWorldMemoryGraphV2Page}] = await Promise.all([
  import('../src/platform/memory/server/intelRuntimeStore'), import('../src/platform/memory/server/worldMemoryGraphV2')]);
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite'));
try {
  const article = (id: string, title: string) => store.upsertWorldMemoryObject({id, kind: 'evidence', subtype: 'news_article', displayLabel: title,
    description: title + '.', reviewStatus: 'verified', metadata: {sourceApp: 'global-feed', originSourceId: 'src-' + id}});
  store.upsertWorldMemoryObject({id: 'person-ada', kind: 'entity', subtype: 'person', displayLabel: 'Ada Lovelace', reviewStatus: 'verified', metadata: {}});
  article('linked', 'Ada Lovelace notes on the engine');
  article('named-1', 'Museum opens Ada Lovelace gallery');
  article('named-2', 'A letter from Ada Lovelace resurfaces');
  article('first-name', 'Ada county budget passes');
  store.upsertWorldMemoryRelation({sourceObjectId: 'linked', targetObjectId: 'person-ada', relationType: 'mentions', status: 'verified', confidence: 0.5, metadata: {}});
  const page = createWorldMemoryGraphV2Page(store, {objectIds: ['person-ada'], limit: 50});
  const nodesOf=(result:any)=>[...result.seedNodes,...result.contextNodes];
  const ids = nodesOf(page).map((node:any) => node.nodeKey.replace('object:', '')).sort();
  assert.deepEqual(ids, ['linked', 'named-1', 'named-2', 'person-ada'], 'the recorded link plus both full-name text matches; a shared first name is excluded');
  const textEdges = page.edges.filter(edge => edge.metadata?.textMatch);
  assert.deepEqual(textEdges.map(edge => edge.sourceNodeKey).sort(), ['object:named-1', 'object:named-2']);
  assert.ok(textEdges.every(edge => edge.metadata?.reviewStatus === 'unreviewed' && edge.metadata?.calibratedProbability === false && /not a reviewed link/.test(String(edge.metadata?.description))));
  assert.equal(page.edges.filter(edge => edge.sourceNodeKey === 'object:linked').length, 1, 'a recorded link is not duplicated as a text match');
  assert.equal(((store as any).db.prepare('SELECT COUNT(*) n FROM intel_world_memory_relations').get() as {n:number}).n, 1, 'nothing is written');
  // The node budget still holds.
  const small = createWorldMemoryGraphV2Page(store, {objectIds: ['person-ada'], limit: 2});
  assert.ok(nodesOf(small).length <= 2);
  // Searching (not opening a record) is unchanged: no text-match edges.
  assert.equal(createWorldMemoryGraphV2Page(store, {query: 'Ada Lovelace', limit: 50}).edges.filter(edge => edge.metadata?.textMatch).length, 0);
  console.log('graphTextMentions: a person map adds labelled, unreviewed full-name text matches within the node budget and writes nothing');
} finally { store.close(); fs.rmSync(directory, {recursive: true, force: true}); }
