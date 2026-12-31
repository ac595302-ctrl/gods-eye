import assert from 'node:assert/strict';
import { REVEAL_HISTORY_MAX, revealPlan, type RevealSource } from '../src/features/world-map/ui/components/ConstructRevealScene';

const point = (key: string) => ({ key, lat: 0, lng: 0 });
const first: RevealSource = { layer: 'events', color: '#fff', points: Array.from({ length: REVEAL_HISTORY_MAX }, (_, index) => point(`item-${index}`)) };
const seen = new Map<string, Set<string>>();
assert.equal(revealPlan(seen, [first])[0].points.length, REVEAL_HISTORY_MAX, 'the first visible set still reveals');
assert.equal(seen.get('events')?.size, REVEAL_HISTORY_MAX);
assert.deepEqual(revealPlan(seen, [first]), [], 'the same records do not reveal again');

const next: RevealSource = { ...first, points: [...first.points.slice(1), point('new')] };
assert.deepEqual(revealPlan(seen, [next])[0].points.map(item => (item as { key?: string }).key), ['new']);
assert.equal(seen.get('events')?.size, REVEAL_HISTORY_MAX, 'history has a fixed bound');
assert.equal(seen.get('events')?.has('item-0'), false, 'a record no longer visible is retired first');
assert.equal(seen.get('events')?.has('item-1'), true, 'visible records remain in animation history');
assert.deepEqual(revealPlan(seen, [next]), [], 'retained visible records do not flash on the next update');

const live: RevealSource = { layer: 'aircraft', color: '#fff', live: true, points: [point('a')] };
assert.equal(revealPlan(seen, [next, live]).length, 1);
assert.deepEqual(revealPlan(seen, [next, { ...live, points: [point('b')] }]), [], 'live position updates do not replay');
revealPlan(seen, []);
assert.equal(seen.size, 0, 'disabled layers release their animation history');
console.log('constructRevealHistory: bounded animation history with stable visible records');
