import assert from 'node:assert/strict';
import {
  isStaleGraphCursorNotice, neuralLoadAllCap, neuralLoadAllNeedsConfirmation, neuralLoadAllStatus, type NeuralLoadAllRun,
} from '../src/features/neural-map/ui/neuralLoadAll';

// The node-cap options the Neural Map offers (index.tsx GRAPH_NODE_LIMIT_OPTIONS), copied as the expected contract.
const options = [50, 100, 250, 500, 1_000, 1_200, 5_000, 10_000, 100_000] as const;

// The cap is the smallest existing option that holds every record, never a made-up value the select cannot show.
assert.equal(neuralLoadAllCap(0, options), 50);
assert.equal(neuralLoadAllCap(1_200, options), 1_200);
assert.equal(neuralLoadAllCap(1_201, options), 5_000);
assert.equal(neuralLoadAllCap(6_000, options), 10_000);
assert.equal(neuralLoadAllCap(10_001, options), 100_000);
assert.equal(neuralLoadAllCap(125_000, options), 100_000);

// Before starting, the run must say so when the map cannot hold everything, or when the count is unknown.
assert.equal(neuralLoadAllNeedsConfirmation(99_999, 100_000), false);
assert.equal(neuralLoadAllNeedsConfirmation(100_000, 100_000), false);
assert.equal(neuralLoadAllNeedsConfirmation(125_000, 100_000), true);
assert.equal(neuralLoadAllNeedsConfirmation(null, 100_000), true);

assert.equal(isStaleGraphCursorNotice('World Memory graph cursor is stale. The map keeps what it already shows.'), true);
assert.equal(isStaleGraphCursorNotice('Unified Memory did not respond within 45 seconds.'), false);
assert.equal(isStaleGraphCursorNotice(undefined), false);

const run = (phase: NeuralLoadAllRun['phase'], total: number | null, cap = 10_000): NeuralLoadAllRun => ({ phase, total, cap, restarts: 0 });
assert.equal(neuralLoadAllStatus(run('loading', 6_000), 2_400), 'Loading all: 2,400 of 6,000 records');
assert.equal(neuralLoadAllStatus(run('loading', null), 2_400), 'Loading all: 2,400 records');
assert.equal(neuralLoadAllStatus(run('stopped', 6_000), 2_400), 'Stopped: 2,400 of 6,000 records kept');
assert.equal(neuralLoadAllStatus(run('done', 6_000), 6_000), 'All 6,000 records loaded');
assert.equal(neuralLoadAllStatus(run('done', 125_000, 100_000), 100_000), '100,000 of 125,000 records: the map limit is 100,000');
// Fewer than counted (Memory changed) is reported, not rounded up to "all".
assert.equal(neuralLoadAllStatus(run('done', 6_000), 5_990), '5,990 of 6,000 records loaded (Unified Memory changed while loading)');
// More than counted (connected records outside the count) never prints "6,010 of 6,000".
assert.equal(neuralLoadAllStatus(run('loading', 6_000), 6_010), 'Loading all: 6,010 records');
// The view hides some loaded records (the native 27 Nov case: 3,528 loaded, Nodes 2,625): the line says how many it shows.
assert.equal(neuralLoadAllStatus(run('done', 3_528), 3_528, 2_625), 'All 3,528 records loaded · 2,625 shown in this view');
assert.equal(neuralLoadAllStatus(run('stopped', 6_000), 2_400, 2_000), 'Stopped: 2,400 of 6,000 records kept · 2,000 shown in this view');
// While pages arrive the shown count changes every frame, so it is left out; and an equal count adds nothing.
assert.equal(neuralLoadAllStatus(run('loading', 6_000), 2_400, 2_000), 'Loading all: 2,400 of 6,000 records');
assert.equal(neuralLoadAllStatus(run('done', 6_000), 6_000, 6_000), 'All 6,000 records loaded');
console.log('neuralLoadAll: ok');

// Rapid append-only loads may paint together. A replacement, a removal,
// a new workspace or a policy change must never reuse a previous picture.
import { pendingProjectionMs } from '../src/features/neural-map/ui/useProgressiveGraph';
const records = Array.from({length: 4800}, (_,i) => ({
  id:String(i), nodeKey:'object:'+i, label:'Record '+i, kind:'entity' as const, weight:1, sourceId:'s',
}));
const links = [{id:'r', sourceNodeKey:'object:0', targetNodeKey:'object:1', sourceId:'s', relation:'refers_to' as const, weight:1}];
const frame = { owner:'a', graph:{nodes:records, edges:links}, shownAt:100 };
const arriving = {nodes:records.concat(records.slice(0,100)), edges:links};
assert.equal(pendingProjectionMs(frame,arriving,'a',110),340);
assert.equal(pendingProjectionMs(frame,arriving,'a',450),0);
assert.equal(pendingProjectionMs(frame,arriving,'b',110),0);
assert.equal(pendingProjectionMs(frame,{...arriving, edges:[]},'a',110),0);
assert.equal(pendingProjectionMs(frame,{...arriving, edges:[{...links[0]}]},'a',110),0);
arriving.nodes[2112] = {...records[2112], label:'Revised label'};
assert.equal(pendingProjectionMs(frame,arriving,'a',110),0);

assert.match(neuralLoadAllStatus({phase:'done',total:null,cap:5000,restarts:0,moreAtCap:true},5000),/More available/);

// A page may be abandoned or the previous node list replaced. Membership from
// an uncommitted page cannot admit its edges or suppress its records later.
import { takeGraphPageMembership, type GraphPageMembership } from '../src/features/neural-map/ui/neuralLoadAll';
import type { WorldMemoryNode } from '../src/types/worldMemory';
const membershipCache = new WeakMap<WorldMemoryNode[], GraphPageMembership>();
const firstPage = records.slice(0, 1200);
const membership = takeGraphPageMembership(membershipCache, firstPage);
membershipCache.set(firstPage, membership);
const append = takeGraphPageMembership(membershipCache, firstPage);
assert.equal(append, membership);
append.ids.add(records[1200].id);
append.keys.add(records[1200].nodeKey);
assert.equal(takeGraphPageMembership(membershipCache, firstPage).ids.has(records[1200].id), false);
const committed = firstPage.concat(records[1200]);
membershipCache.set(committed, append);
assert.equal(takeGraphPageMembership(membershipCache, committed).keys.has(records[1200].nodeKey), true);
const replaced = committed.slice(1);
const changed = takeGraphPageMembership(membershipCache, replaced);
assert.equal(changed.keys.has(records[0].nodeKey), false);
assert.equal(changed.ids.has(records[1200].id), true);
