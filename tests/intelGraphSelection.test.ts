import assert from 'node:assert/strict';
import type { GraphRecord, GraphRelation, ResolvedGraphHandoff } from '../src/shared/graphHandoff';
import { intelGraphContext, intelGraphRows } from '../src/features/intel-search/ui/intelGraphSelection';

const pin = { revision: 0, sourceIds: [{ sourceId: 'origin', version: 'b'.repeat(16) }], originals: [] };
const items = Array.from({ length: 60 }, (_, i): GraphRecord => ({
  ...pin, objectId: 'record-' + i, title: 'Same name', kind: 'place', subtype: null, location: null,
  reviewStatus: 'reviewed', epistemicClass: 'observed',
}));
const relations = Array.from({ length: 200 }, (_, i): GraphRelation => ({
  ...pin, relationId: 'link-' + i, sourceObjectId: items[i % 2].objectId, targetObjectId: items[1 - i % 2].objectId,
  direction: i === 2 ? 'symmetric' : 'directed', label: 'Related', relationType: 'related',
  status: i === 1 ? 'verified' : 'draft', basis: 'source', validationStatus: 'pending',
  epistemicStatus: 'provisional', scheme: null, validFrom: null, validTo: null,
  sourceIds: [{ sourceId: 'edge-source-' + i, version: 'c'.repeat(64) }],
  originals: [{ originalId: 'original-' + i, sha256: 'd'.repeat(64) }],
}));
const checked: ResolvedGraphHandoff = {
  version: 2, stage: 'verify', purpose: 'display', consumer: 'intel-search', destination: 'intel-search', origin: 'neural-map',
  scope: 'investigative', proofDigest: 'a'.repeat(64), policyFingerprint: 'read-policy', graphRevision: 4,
  expiresAt: null, resolvedAt: '2026-12-01T00:00:00Z', items, relations,
};
const temporary:ResolvedGraphHandoff={...checked,
  items:items.slice(0,2).map(o=>({...o,epistemicClass:'asserted_claim',sourceIds:[],originals:[]})),
  relations:[{...relations[0],basis:'operator',sourceIds:[],originals:[],epistemicStatus:'asserted'}]};
assert.equal(intelGraphContext(temporary),null);
assert.equal(intelGraphContext(temporary,Date.now(),true)?.rows.length,3);
assert.equal(intelGraphContext({...temporary,relations:[relations[0]]},Date.now(),true),null);
assert.equal(intelGraphContext({...temporary,items:temporary.items.map(o=>({...o,sourceIds:pin.sourceIds}))},Date.now(),true),null);
const view = intelGraphContext(checked);
assert.ok(view);
assert.equal(view.rows.length, 260);
assert.equal(intelGraphRows(view, 'record', 'same name', 0).count, 60);
assert.equal(intelGraphRows(view, 'connection', 'draft', 0).count, 199);
assert.equal(intelGraphRows(view, 'connection', 'symmetric', 0).count, 1);
assert.equal(intelGraphRows(view, 'connection', 'original-199', 0).count, 1);
assert.equal(intelGraphRows(view, 'connection', 'edge-source-199', 0).count, 1);
const edges = Array.from({ length: 17 }, (_, i) => intelGraphRows(view, 'connection', '', i).rows).flat();
assert.deepEqual(edges.map(row => row.kind === 'connection' && row.edge), relations);
assert.deepEqual(edges.slice(0, 2).map(row => row.kind === 'connection' && [row.from.number, row.to.number]), [[1, 2], [2, 1]]);
const denied: Partial<ResolvedGraphHandoff>[] = [
  { stage: 'prepare' }, { consumer: undefined }, { consumer: 'sheet' }, { destination: 'report-studio' },
  { origin: 'world-map' }, { expiresAt: '2026-01-01T00:00:00Z' }, { proofDigest: '' },
  { items: [...items, { ...items[0], objectId: 'overflow' }] },
  { items: [items[0], { ...items[1], sourceIds: [] }] },
  { relations: [...relations, { ...relations[0], relationId: 'overflow' }] },
  { relations: [{ ...relations[0], sourceIds: [] }] },
  { relations: [{ ...relations[0], basis: 'operator' }] }, { relations: [{ ...relations[0], targetObjectId: 'missing' }] },
  { relations: [{ ...relations[0], validTo: '2026-01-01T00:00:00Z' }] },
];
for (const bad of denied) assert.equal(intelGraphContext({ ...checked, ...bad }), null);
console.log('Intel Search graph selection checks passed.');
