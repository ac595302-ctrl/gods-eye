import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { createWorldMemoryGraphV2Page, createWorldMemoryGraphEdgePage } from '../src/platform/memory/server/worldMemoryGraphV2';
import { NeuralResearchSources } from '../src/features/ask-ai/server/research/neuralSources';
import { neuralResearchScopeSchema } from '../src/shared/neuralResearch';
import { nodeIsEvidence } from '../src/features/neural-map/ui/neuralGraphSemantics';
import { fuzzyTextScore } from '../src/utils/fuzzyTextSearch';
import { buildNeuralSearchIndex, neuralSearchRecord, searchNeuralIndex, neuralSearchWindow } from '../src/features/neural-map/ui/neuralSearch';
import { clearNeuralGraphWorkspaceCache, rememberNeuralGraphWorkspace, restoreNeuralGraphWorkspace, neuralGraphCacheUsage } from '../src/features/neural-map/ui/neuralGraphWorkspaceCache';

import {createProjectionCache, projectWorldMemoryNodes, projectWorldMemoryGraph} from '../src/features/neural-map/runtime/canonicalGraphProjection';
const project=projectWorldMemoryGraph as (input:any,nodes?:any)=>any;
const node = (id: string, kind = 'entity') => ({ id, nodeKey: `object:${id}`, sourceId: 's0', kind, label: `Record ${id}`, weight: 0.8, metadata: { canonicalObjectId: id, objectType: 'person', sourceCount: 8, aliases: ['Hurricane alias'], summary: 'Evidence for record' } });
const edge = (id: string) => ({ id, sourceId: 's0', sourceNodeKey: 'object:a', targetNodeKey: 'object:b', relation: 'linked_to', weight: 0, metadata: {confidenceOrigin:'supplied', confidence: 0, status: 'verified', evidence: [{ text: 'Canonical supporting passage' }] } });
const projected = project({ nodes: [node('a'), node('b', 'claim')], edges: [edge('one'), edge('two')] });
assert.equal(projected.nodes[0].entity.type, 'person');
assert.equal(projected.nodes[0].entity.metadata.sourceCount, 8);
assert.deepEqual(projected.nodes[0].entity.aliases, ['Hurricane alias']);
assert.ok(nodeIsEvidence(projected.nodes[1]));
assert.equal(projected.links.length, 2, 'parallel evidence assertions survive');
assert.equal(projected.links[0].connection.confidence, 0, 'zero confidence must not become 50%');
assert.ok(projected.links[0].connection.evidence.includes('Canonical supporting passage'));
assert.ok(!projected.links[0].connection.evidence.includes('[object Object]'));
assert.equal(project({ nodes: [node('a'), node('b', 'claim')], edges: [edge('one')] }, projected.nodes).nodes, projected.nodes, 'edge-only refresh retains search projection identity');

// The visual wrapper receives coordinates from the canvas. Reuse derived label work
// across immutable pages, with fresh visual state and exact merged source counts.
const renderCache = createProjectionCache();
const first = {...node('sample'), kind:'entity' as const, metadata:{sourceCount:1}};
const side = {...first, id:'other', sourceId:'s1', weight:.4};
const rendered = projectWorldMemoryNodes([first], renderCache);
Object.assign(rendered[0], {x:77});
const same = projectWorldMemoryNodes([first], renderCache);
assert.equal(same[0].entity, rendered[0].entity);
assert.ok(!('x' in same[0]));
assert.equal(projectWorldMemoryNodes([first, side, side], renderCache)[0].worldMemorySourceCount, 2);
assert.equal(projectWorldMemoryNodes([first], renderCache)[0].worldMemorySourceCount, 1);
const edited = projectWorldMemoryNodes([{...first, label:'New verified name'}], renderCache);
assert.equal(edited[0].entity.name,'New verified name');
assert.notEqual(edited[0].entity, rendered[0].entity);
const records = Array.from({ length: 801 }, (_, i) => neuralSearchRecord({ id: `n${i}`, name: `Hurricane ${i}`, entity: { description: 'Storm coverage from Texas', aliases: ['Polo'] } }));
const index = await buildNeuralSearchIndex(records);
for (const query of ['hurricnae', 'Polo', 'Hurricane 9', 'zzzzzzzzz', 'storm texas']) {
  const result = await searchNeuralIndex(index, query);
  assert.deepEqual(result.ids, records.filter((record) => fuzzyTextScore(query, record.values) > 0).map((record) => record.id), `fuzzy recall parity: ${query}`);
}
let ticks = 0;
await searchNeuralIndex(index, 'hurricnae', () => ++ticks > 1);
const all = { nodes: records.map(({ id }) => ({ id })), links: records.slice(1).map(({ id }) => ({ source: 'n0', target: id })) };
assert.equal(neuralSearchWindow(all, all.nodes.map(({ id }) => id), 801).links.length, 800, 'no 700 edge clipping');
const window = neuralSearchWindow(all, ['n0'], 50);
assert.equal(window.links.length, 49, 'every visible edge has both endpoints');
clearNeuralGraphWorkspaceCache();
rememberNeuralGraphWorkspace('rich', { graph: { nodes: Array.from({ length: 100_000 }, (_, i) => node(`n${i}`)) as never[], edges: [] }, meta: { totalEligible: 100_000, hasMore: false }, hasLoaded: true });
assert.equal(restoreNeuralGraphWorkspace('rich'), null, 'one oversized workspace cannot bypass RAM admission');
assert.equal(neuralGraphCacheUsage().bytes, 0);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'neural-remediation-'));
const previous = process.env.GODS_EYE_WORLD_MEMORY_DIR;
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(dir, 'memory');
const dbPath = path.join(dir, 'runtime.sqlite');
const store = new IntelRuntimeStore(dbPath);
try {
  const db = (store as any).db as Database.Database;
  const sourceInsert = db.prepare(`INSERT INTO intel_world_memory_sources(id,title,source_app,source_kind,scope_key,sensitivity,encryption_state,content_hash,created_at,updated_at) VALUES(?,?,'test','fixture','audit','internal','plaintext',?,'2026-01-01','2026-01-01')`);
  for (let i = 0; i < 800; i++) sourceInsert.run(`s${i}`, `Source ${i}`, `h${i}`);
  for (let i = 0; i < 8; i++) store.upsertWorldMemoryObject({ id: `o${i}`, kind: 'entity', subtype: 'person', displayLabel: `Audit record ${i}`, reviewStatus: 'verified' }, { sourceId: i === 7 ? 's799' : 's0' });
  // Both endpoints belong to s0. Neither that fact nor an observation from s1
  // attributes an unrelated assertion to the s0-scoped reader.
  for (const [id, originSourceId] of [['unattributed',undefined],['separate','s1']] as const) {
    store.upsertWorldMemoryRelation({ id, relationKey: id, originSourceId, sourceObjectId:'o0', targetObjectId:'o2',
      relationType:'linked_to', status:'verified', confidence:.8, evidence:[{text:'An unrelated observation'}] });
  }
  store.upsertWorldMemoryRelation({ id: 'edge02', originSourceId: 's0', sourceObjectId: 'o0', targetObjectId: 'o2', relationType: 'linked_to', status: 'verified', confidence: 0.9, evidence: [{ text: 'Same event evidence' }] });
  let cursor: string | undefined;
  const seen = new Set<string>(), relations = new Set<string>();
  for (let pages = 0; pages < 20; pages++) {
    const page = createWorldMemoryGraphV2Page(store, { sourceIds: ['s0'], limit: 2, cursor });
    [...page.seedNodes, ...page.contextNodes].forEach((n) => seen.add(n.id));
    [...page.edges, ...(page.incidentEdges || [])].forEach((e) => relations.add(e.id));
    cursor = page.cursor;
    if (!cursor) break;
  }
  assert.equal(seen.size, 7);
  assert.equal(relations.has('unattributed'), false);
  assert.equal(relations.has('separate'), false);
  assert.ok(relations.has('edge02'), 'scoped cross-page relation is discoverable');
  assert.equal(createWorldMemoryGraphV2Page(store, { sourceIds: [], limit: 10 }).counts.returnedNodes, 0);
  for (let i = 0; i < 735; i++) store.upsertWorldMemoryRelation({ id: `parallel${i}`, relationKey: `fixture-assertion-${i}`, originSourceId: 's0', sourceObjectId: 'o0', targetObjectId: 'o2', relationType: 'linked_to', status: 'verified', confidence: 0, evidence: [{ text: `Distinct assertion ${i}` }] });
  const denseRevision = store.getWorldMemoryGraphRevision();
  const allEdges = new Map<string, unknown>();
  let edgeOffset: number | undefined;
  do {
    const edgePage = createWorldMemoryGraphEdgePage(store, { objectIds: ['o0'], sourceIds: ['s0'], graphRevision: denseRevision, offset: edgeOffset });
    edgePage.edges.forEach((edge) => allEdges.set(edge.id, edge));
    edgeOffset = edgePage.nextOffset;
  } while (edgeOffset != null);
  assert.ok(!allEdges.has('unattributed') && !allEdges.has('separate'));
  assert.equal(allEdges.size, 736, 'dense connection pages preserve every parallel assertion beyond 500/700');
  assert.equal(createWorldMemoryGraphEdgePage(store, { objectIds: [], graphRevision: denseRevision }).edges.length, 0);
  // Background intake writes between connection reads (owner, 26 Nov 2026). A batch's first page is served at the
  // current revision and names it; only a continuation page whose revision moved is refused, naming the current one.
  store.upsertWorldMemoryRelation({ id: 'edge-late', originSourceId: 's0', sourceObjectId: 'o0', targetObjectId: 'o1', relationType: 'linked_to', status: 'verified', confidence: 0.8, evidence: [{ text: 'Written during the connection read' }] });
  const movedRevision = store.getWorldMemoryGraphRevision();
  assert.notEqual(movedRevision, denseRevision, 'the late write moves the graph revision');
  const firstAfterWrite = createWorldMemoryGraphEdgePage(store, { objectIds: ['o0'], sourceIds: ['s0'], graphRevision: denseRevision });
  assert.equal(firstAfterWrite.graphRevision, movedRevision, 'the first page names the revision it was read at');
  assert.equal(firstAfterWrite.edges.length, 500);
  assert.throws(() => createWorldMemoryGraphEdgePage(store, { objectIds: ['o0'], sourceIds: ['s0'], graphRevision: denseRevision, offset: firstAfterWrite.nextOffset }),
    (error: any) => error.statusCode === 409 && error.detail?.graphRevision === movedRevision, 'a continuation page at an older revision is refused with the current one');
  const lateEdges = new Set<string>();
  for (let offset: number | undefined = 0; offset != null;) {
    const page = createWorldMemoryGraphEdgePage(store, { objectIds: ['o0'], sourceIds: ['s0'], graphRevision: movedRevision, offset });
    page.edges.forEach((edge) => lateEdges.add(edge.id)); offset = page.nextOffset;
  }
  assert.equal(lateEdges.size, 737, 'restarting the batch at the named revision reads every relation, including the late one');
  // Owner, 30 Nov 2026: a continuation that names the last relation it read is never refused, and a commit between two
  // pages neither repeats nor skips a relation that was there when the read started.
  const keyed: string[] = [];
  const keyedFirst = createWorldMemoryGraphEdgePage(store, { objectIds: ['o0'], sourceIds: ['s0'], graphRevision: 0 });
  keyed.push(...keyedFirst.edges.map((edge) => edge.id));
  store.upsertWorldMemoryRelation({ id: 'edge-between-pages', originSourceId: 's0', sourceObjectId: 'o0', targetObjectId: 'o3', relationType: 'linked_to', status: 'verified', confidence: 0.8, evidence: [{ text: 'Written between two connection pages' }] });
  for (let after = keyedFirst.next; after;) {
    const page = createWorldMemoryGraphEdgePage(store, { objectIds: ['o0'], sourceIds: ['s0'], graphRevision: 0, after });
    keyed.push(...page.edges.map((edge) => edge.id)); after = page.next;
  }
  assert.equal(keyed.length, 737, 'keyed pages read every relation that was there at the start');
  assert.equal(new Set(keyed).size, 737, 'a commit between two pages repeats nothing');
  assert.ok(!keyed.includes('edge-between-pages'), 'a relation written after the read started belongs to the next read');
  const research = new NeuralResearchSources(store);
  for (const count of [200, 201, 800]) {
    const ids = Array.from({ length: count }, (_, i) => `s${i}`);
    assert.ok(neuralResearchScopeSchema.safeParse({ sourceIds: ids }).success);
    assert.equal(research.search('Audit', 0, { sourceIds: ids }).objects.some((o) => o.id === 'o7'), count === 800);
  }
  const scope = Array.from({ length: 800 }, (_, i) => `s${i}`);
  db.prepare("UPDATE intel_world_memory_sources SET deleted_at = '2026-09-30' WHERE id = 's799'").run();
  assert.equal(research.read('o7', { sourceIds: scope }), null, 'deleted-source visibility stays fail closed');
  const before = store.getWorldMemoryStatus();
  assert.deepEqual(store.getWorldMemoryStatus(), before);
  const external = new Database(dbPath);
  external.prepare("UPDATE intel_world_memory_sources SET deleted_at = '2026-09-30' WHERE id = 's0'").run();
  external.close();
  const after = store.getWorldMemoryStatus();
  assert.equal(after.sourceCount, before.sourceCount - 1, 'external writer invalidates exact counts');
  assert.equal(after.objectCount, 0, 'source deletion invalidates object liveness');
} finally {
  store.close(); fs.rmSync(dir, { recursive: true, force: true });
  if (previous == null) delete process.env.GODS_EYE_WORLD_MEMORY_DIR; else process.env.GODS_EYE_WORLD_MEMORY_DIR = previous;
}
console.log('Neural audit remediation correctness tests passed.');
