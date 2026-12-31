import assert from 'node:assert/strict';
import type { GraphRecord, GraphRelation, ResolvedGraphHandoff } from '../src/shared/graphHandoff';
import { strokePage, worldGraphOverlay } from '../src/features/world-map/runtime/worldGraphOverlay';

const source = { sourceId: 'selected-source', version: 'b'.repeat(16) };
const witness = { revision: 0, sourceIds: [source], originals: [{ originalId: 'archived', sha256: 'c'.repeat(64) }] };
const record = (n: number, lat = n, lng = n): GraphRecord => ({
  ...witness, objectId: 'object-' + n, title: 'Same name', kind: 'place', subtype: null,
  reviewStatus: 'reviewed', epistemicClass: 'observed', location: { lat, lng, basis: 'recorded' },
});
const link = (n: number, a: number, b: number): GraphRelation => ({
  ...witness, relationId: 'connection-' + n, sourceObjectId: 'object-' + a, targetObjectId: 'object-' + b,
  direction: 'directed', status: 'draft', relationType: 'reports_to', label: 'Reports to', basis: 'source',
  validationStatus: 'pending', epistemicStatus: 'provisional', scheme: null, validFrom: null, validTo: null,
});
const graph: ResolvedGraphHandoff = {
  version: 2, stage: 'verify', purpose: 'display', origin: 'neural-map', destination: 'world-map',
  scope: 'investigative', policyFingerprint: 'policy', proofDigest: 'a'.repeat(64), graphRevision: 4,
  resolvedAt: '2026-12-01T00:00:00Z', expiresAt: null,
  items: [record(0, 0, -180), record(1), record(2, 0, 180), { ...record(3), location: null }],
  relations: [link(0, 1, 0), { ...link(1, 0, 1), status: 'verified' },
    { ...link(2, 2, 1), direction: 'symmetric' }, link(3, 0, 2), link(4, 2, 3)],
};
const view = worldGraphOverlay(graph);
assert.ok(view);
assert.equal(view.records.length, 4);
assert.equal(view.placed, 3);
assert.equal(view.sites.length, 2);
assert.equal(view.sites[0].count, 2);
assert.equal(view.strokes.length, 1);
assert.equal(view.strokes[0].count, 3);
assert.equal(view.coincident, 1);
assert.equal(view.missing, 1);
assert.deepEqual(view.links.map(row => row.edge), graph.relations);
assert.deepEqual(view.links.map(row => [row.from.number, row.to.number]), [[2, 1], [1, 2], [3, 2], [1, 3], [3, 4]]);
assert.deepEqual(view.records.map(row => row.record), graph.items);
assert.doesNotMatch(JSON.stringify([view.sites, view.strokes]), /connection-|object-|selected-source|archived|Same name/);

for (const override of [
  { stage: 'prepare' as const }, { destination: 'neural-map' as const }, { expiresAt: '2026-11-30T00:00:00Z' },
  { items: graph.items.map(r => ({ ...r, location: null })) },
  { items: [record(0), record(1), record(2, NaN), record(3)] },
  { items: [record(0), record(1, 1, 181), record(2), record(3)] },
  { items: graph.items.map(r => ({ ...r, sourceIds: [] })) },
  { items: [...graph.items, record(0)] }, { relations: [link(0, 3, 4)] },
  { relations: [link(0, 0, 0)] }, { relations: [link(0, 0, 1), link(0, 1, 2)] },
  { relations: [{ ...link(0, 0, 1), basis: 'operator' as const }] },
  { relations: [{ ...link(0, 0, 1), validTo: '2026-11-30T00:00:00Z' }] },
] as Partial<ResolvedGraphHandoff>[]) assert.equal(worldGraphOverlay({ ...graph, ...override }), null);

const items = Array.from({ length: 60 }, (_, i) => ({ ...record(i), originals: [] }));
const relations: GraphRelation[] = [];
for (let a = 0; a < 60; a++) for (let b = a + 1; b < 60 && relations.length < 200; b++)
  relations.push({ ...link(relations.length, a, b), originals: [] });
const full = worldGraphOverlay({ ...graph, items, relations });
assert.ok(full);
const first = strokePage(full, true, 0), second = strokePage(full, true, 1);
assert.equal(full.links.length, 200);
assert.equal(first.strokes.length, 150);
assert.equal(second.strokes.length, 50);
assert.deepEqual([...first.strokes, ...second.strokes], full.strokes);
assert.deepEqual(strokePage(full, false, 1).strokes, full.strokes);
assert.equal(worldGraphOverlay({ ...graph, items: [...items, record(60)], relations }), null);
assert.equal(worldGraphOverlay({ ...graph, items, relations: [...relations, link(200, 58, 59)] }), null);
console.log('World Map temporary graph projection passed');
