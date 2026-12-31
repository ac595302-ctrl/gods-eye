import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { chainColumns, chainFindings, dateWords, onScale, STATEMENTS, statedRelation, type Chain } from '../src/features/unified-memory/ui/entities/chainModel';

// The order on screen: what came first stands left; a contradiction runs backwards; a recorded circle ends.
const nodes = (...ids: string[]) => ids.map(id => ({ id })), edge = (from: string, to: string) => ({ id: from + to, from, to });
const columns = (ids: string[], edges: ReturnType<typeof edge>[], back: string[] = []) => Object.fromEntries(chainColumns(nodes(...ids), edges, new Set(back)));
assert.deepEqual(columns(['c', 'a', 'b'], [edge('a', 'b'), edge('b', 'c')]), { a: 0, b: 1, c: 2 });
assert.deepEqual(columns(['a', 'b', 'c', 'd'], [edge('a', 'b'), edge('b', 'c'), edge('d', 'c')]), { a: 0, b: 1, c: 2, d: 1 }, 'a lone cause stands right before its effect');
assert.deepEqual(columns(['a', 'b', 'c'], [edge('a', 'b'), edge('b', 'c')], ['ab']), { b: 0, a: 1, c: 1 }, 'a step that its dates contradict is placed by its dates');
assert.deepEqual(columns(['a', 'b'], [edge('a', 'b'), edge('b', 'a')]), { a: 0, b: 1 }, 'a circle does not spin');
assert.deepEqual(columns(['a'], []), { a: 0 });

assert.equal(dateWords('2026-09-05'), '5 September 2026'); assert.equal(dateWords('2026-09'), 'September 2026'); assert.equal(dateWords('2026'), '2026');
const node = (id: string, iso?: string) => ({ id, label: id, kind: 'event', time: iso ? { iso, value: iso, basis: 'occurrence' as const } : { basis: 'unknown' as const }, challenges: [] });
const scale = onScale([node('month', '2026-09'), node('day', '2026-09-16'), node('none')]);
assert.equal(scale.undated, 1); assert.deepEqual(scale.items.map(item => item.id), ['month', 'day']);
assert.deepEqual([scale.items[0].from, scale.items[0].to, scale.items[1].from], [0, 1, 0.5], 'September has 30 days; the 16th starts in its middle');

const chain = { subject: { id: 'c', label: 'C' }, nodes: [node('a'), node('b'), node('c')], edges: [edge('a', 'c'), edge('b', 'c')], paths: [], explanations: [{ effectId: 'c', edgeIds: ['ac', 'bc'] }],
  gaps: [{ kind: 'time-unknown', nodeId: 'a', text: '' }, { kind: 'time-conflict', edgeId: 'bc', text: 'late' }], truncated: { nodes: false, edges: false, paths: false }, limits: [] } as unknown as Chain;
assert.deepEqual(chainFindings(chain).map(item => item.kind), ['dates', 'rivals', 'undated'], 'the hardest contradiction comes first');

// A person's decisions on the real store, as the page sends them: each one changes the chain and can be taken back.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-event-chain-view-')); process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(root, 'world-memory');
const store = new IntelRuntimeStore(path.join(root, 'runtime.sqlite'));
const event = (label: string) => store.upsertWorldMemoryObject({ kind: 'event', canonicalKey: 'event:' + label, displayLabel: label } as any).id;
const crane = event('Crane collapse'), closed = event('Terminal closed'), late = event('Shipments late');
const relate = (one: string, other: string, label: string) => { const statement = STATEMENTS.find(item => item.label === label)!; return store.upsertWorldMemoryRelation({ ...statedRelation(one, other, statement), status: 'verified', epistemicStatus: 'operator_stated', metadata: { statedBy: 'operator' } } as any)!; };
const read = () => store.readEventChain({ subjectId: closed, direction: 'both', depth: 3 }), step = (id: string) => read().edges.find(item => item.id === id);
const cause = relate(closed, crane, 'was caused by'), delay = relate(closed, late, 'delayed');
assert.deepEqual([step(cause.id)!.from, step(cause.id)!.to], [crane, closed]); assert.deepEqual([step(delay.id)!.from, step(delay.id)!.to], [closed, late], 'stored from the later event, read from the earlier one');
assert.equal(step(cause.id)!.review, 'reviewed');
const decide = (id: string, state: Record<string, string>) => { const current = store.getWorldMemoryRelation(id)!; store.upsertWorldMemoryRelation({ ...current, ...state, metadata: { operatorDecision: 'test' }, id } as any); };
const before = { status: step(cause.id)!.status!, epistemicStatus: step(cause.id)!.epistemicStatus! };
decide(cause.id, { epistemicStatus: 'disputed' }); assert.equal(step(cause.id)!.review, 'disputed');
decide(cause.id, before); assert.equal(step(cause.id)!.review, 'reviewed');
decide(cause.id, { status: 'rejected' }); assert.equal(step(cause.id), undefined, 'a removed step leaves the chain');
decide(cause.id, before); assert.equal(step(cause.id)!.review, 'reviewed', 'and comes back with Undo');
store.deleteWorldMemoryRelation(delay.id, 'operator_took_back'); assert.equal(step(delay.id), undefined);
store.close?.(); fs.rmSync(root, { recursive: true, force: true });
console.log('Event chain view: order, contradictions, time scale, findings and decisions hold.');
