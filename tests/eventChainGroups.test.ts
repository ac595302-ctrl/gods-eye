import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { eventChainGroups, type EventChainGroupOwner } from '../src/platform/memory/server/analysis/eventChainGroups';
import { chainPicture, groupsOf, spanWords } from '../src/features/unified-memory/ui/entities/chainGroups';
import { STATEMENTS, statedRelation, type Chain } from '../src/features/unified-memory/ui/entities/chainModel';

// Groups are a way to draw the chain (owner, 24 Dec 2026). They follow recorded facts, and no record changes.
const node = (id: string, iso?: string, precision = 'day') => ({ id, label: id.toUpperCase(), kind: 'event', time: iso ? { iso, value: iso, precision, basis: 'occurrence' as const } : { basis: 'unknown' as const }, challenges: [] });
const nodes = [node('subject', '2026-03-10'), node('a', '2026-03-09'), node('b', '2026-03-10'), node('c', '2026-03-12'), node('late', '2026-03-29'), node('month', '2026-03', 'month'), node('none')];
const objects: Record<string, any> = { strike: { kind: 'event' }, topic: { kind: 'topic' }, port: { kind: 'place', subtype: 'port', displayLabel: 'North port' }, land: { kind: 'place', subtype: 'country', displayLabel: 'A country' } };
const owner = (parents: Record<string, string>, places: Record<string, string>): EventChainGroupOwner => ({
  getWorldMemoryObject: id => objects[id] || null,
  readWorldMemoryHierarchyLinks: id => ({ links: parents[id] ? [{ parentId: parents[id], parentLabel: 'Strike at three terminals' }] : [] }),
  listWorldMemoryRelations: ({ objectIds }) => ({ relations: objectIds.filter(id => places[id]).map(id => ({ sourceObjectId: id, targetObjectId: places[id], relationType: 'located_at', status: 'draft' })) as any }),
});
const read = (parents: Record<string, string>, places: Record<string, string> = {}) => eventChainGroups(owner(parents, places), { subject: { id: 'subject', label: 'S', kind: 'event' } as any, nodes: nodes as any, policyProfile: 'local_operator' as any });
assert.deepEqual(read({ subject: 'strike', a: 'strike', b: 'strike', c: 'strike' }), [{ id: 'part-of:strike', label: 'Strike at three terminals', why: 'part-of', nodeIds: ['a', 'b', 'c'] }], 'the centre stands alone');
assert.deepEqual(read({ a: 'strike', b: 'strike' }), [], 'two events are not a group by themselves');
assert.deepEqual(read({ a: 'topic', b: 'topic', c: 'topic' }), [], 'a shared topic is not a larger event');
const all = (place: string) => Object.fromEntries(nodes.map(item => [item.id, place]));
assert.deepEqual(read({}, all('port')).map(group => [group.label, group.why, group.nodeIds]), [['North port', 'place-week', ['a', 'b', 'c']]], 'one place and one week; a month or no date does not say which week');
assert.deepEqual(read({}, all('land')), [], 'a country is too large to say that events belong together');

const edge = (from: string, to: string) => ({ id: from + to, from, to, review: 'reported', relationType: 'causes' });
const chain = (edges: any[], gaps: any[] = []) => ({ subject: { id: 'subject', label: 'S' }, nodes, edges, gaps, groups: [{ id: 'g', label: 'G', why: 'part-of', nodeIds: ['a', 'b', 'c'] }] }) as unknown as Chain, none = { made: [], gone: [], out: {} };
const plain = chain([edge('a', 'subject'), edge('b', 'subject'), edge('a', 'b'), edge('subject', 'late')]);
const picture = chainPicture(plain, groupsOf(plain, none));
assert.deepEqual(picture.lines.map(line => [line.from, line.to, line.edges.length]), [['g', 'subject', 2], ['subject', 'late', 1]], 'steps between the same two cards are one line'); assert.equal(picture.inside.get('g')?.length, 1);
assert.deepEqual(groupsOf(chain([edge('a', 'subject'), edge('subject', 'c')]), none), [], 'the app never groups events that stand on both sides of another one');
assert.deepEqual(groupsOf(plain, { ...none, out: { g: ['c'] } })[0].nodeIds, ['a', 'b']); assert.deepEqual(groupsOf(plain, { ...none, out: { g: ['c', 'b'] } }), []); assert.deepEqual(groupsOf(plain, { ...none, gone: ['g'] }), []);
assert.deepEqual(groupsOf(plain, { ...none, made: [{ id: 'own', label: 'Mine', nodeIds: ['month', 'a', 'subject'] }] }).map(group => [group.id, group.nodeIds]), [['own', ['month', 'a']], ['g', ['b', 'c']]], 'a person’s own group comes first and never holds the centre');
assert.equal(spanWords(nodes.slice(1, 4) as any), '9 to 12 March 2026'); assert.equal(spanWords([nodes[1]] as any), '9 March 2026'); assert.equal(spanWords([node('x')] as any), 'No date'); assert.equal(spanWords([node('x', '2026-02-27'), node('y', '2026-03-02')] as any), '27 February to 2 March 2026');

// The real store: the reads work on its own tables, and reading groups writes nothing.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-event-chain-groups-')); process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(root, 'world-memory');
const store = new IntelRuntimeStore(path.join(root, 'runtime.sqlite'));
const event = (label: string, date?: string) => store.upsertWorldMemoryObject({ kind: 'event', canonicalKey: 'event:' + label, displayLabel: label, ...(date && { metadata: { occurredAt: date } }) } as any).id;
const ids = ['One', 'Two', 'Three'].map((label, index) => event(label, `2026-03-1${index}`)), wait = event('Wait', '2026-03-14'), led = STATEMENTS.find(item => item.label === 'was caused by')!;
for (const id of ids) store.upsertWorldMemoryRelation(statedRelation(wait, id, led) as any);
const saved = store.readEventChain({ subjectId: wait, direction: 'both', depth: 2 }); assert.equal(saved.edges.length, 3); assert.deepEqual(store.readEventChainGroups(saved), []);
const place = store.upsertWorldMemoryObject({ kind: 'place', subtype: 'port', canonicalKey: 'place:north-port', displayLabel: 'North port' } as any).id;
for (const id of ids) store.upsertWorldMemoryRelation({ sourceObjectId: id, targetObjectId: place, relationType: 'located_at', status: 'draft' } as any);
const before = store.readEventChain({ subjectId: wait, direction: 'both', depth: 2 }), found = store.readEventChainGroups(before);
assert.deepEqual(found.map(group => [group.label, group.nodeIds.length]), [['North port', 3]]); assert.equal(store.readEventChain({ subjectId: wait, direction: 'both', depth: 2 }).graphRevision, before.graphRevision);
store.close?.(); fs.rmSync(root, { recursive: true, force: true });
console.log('Event chain groups: recorded facts, own groups and the drawing hold.');
