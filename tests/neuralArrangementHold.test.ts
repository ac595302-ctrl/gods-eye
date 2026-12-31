import assert from 'node:assert/strict';
import { neuralArrangementHold } from '../src/features/neural-map/ui/neuralArrangementHold';

// The map placed two records; By type moves them for display. Saves must keep the map's own placement.
const a: { x?: number; y?: number; z?: number; fx?: number; fy?: number; fz?: number } = { x: 1, y: 2, z: 3 };
const b: { x?: number; y?: number; z?: number; fx?: number; fy?: number; fz?: number } = { x: -4, y: 5, z: 0, fx: -4, fy: 5, fz: 0 };
const nodes = [a, b];
const move = (node: typeof a, x: number, y: number, z: number) => { node.x = node.fx = x; node.y = node.fy = y; node.z = node.fz = z; };
const saved: Array<Array<[number | undefined, number | undefined, number | undefined]>> = [];
const save = () => { saved.push(nodes.map(node => [node.x, node.y, node.z])); };

const hold = neuralArrangementHold();
hold.save(save);
assert.deepEqual(saved.at(-1), [[1, 2, 3], [-4, 5, 0]], 'without an arrangement a save writes the nodes as they are');
assert.equal(hold.active, false);

// By type.
hold.beforeMove(nodes, true); move(a, 10, 0, 0); move(b, 20, 0, 0);
assert.equal(hold.active, true);
hold.save(save);
assert.deepEqual(saved.at(-1), [[1, 2, 3], [-4, 5, 0]], 'a save during By type writes where the map placed the nodes');
assert.deepEqual([a.x, a.y, a.z, a.fx, b.x, b.fx], [10, 0, 0, 10, 20, 20], 'the arrangement is shown again after the save');
assert.equal(a.fx, 10);

// By connections, straight from By type: the map's own placement is still what was there before the first arrangement.
hold.beforeMove(nodes, true); move(a, 30, 1, 0); move(b, 40, 1, 0);
hold.save(save);
assert.deepEqual(saved.at(-1), [[1, 2, 3], [-4, 5, 0]], 'a second arrangement keeps the placement from before the first');
assert.deepEqual([a.x, b.x], [30, 40]);

// A save that fails still puts the arrangement back.
assert.throws(() => hold.save(() => { throw new Error('storage full'); }), /storage full/);
assert.deepEqual([a.x, a.y, b.x, b.y], [30, 1, 40, 1], 'a failed save leaves the arrangement on screen');

// As connected again (a permanent move): the hold ends and saves write the nodes as they are.
hold.beforeMove(nodes, false); move(a, 1, 2, 3); move(b, -4, 5, 0);
assert.equal(hold.active, false);
hold.save(save);
assert.deepEqual(saved.at(-1), [[1, 2, 3], [-4, 5, 0]]);

// An edit after an arrangement (permanent) is saved as made, never replaced by the older placement.
hold.beforeMove(nodes, true); move(a, 9, 9, 9);
hold.beforeMove(nodes, false); move(a, 7, 7, 7);
hold.save(save);
assert.deepEqual(saved.at(-1), [[7, 7, 7], [-4, 5, 0]], 'a permanent move ends the hold');

// Unfixed nodes stay unfixed in what is saved and on screen.
const free: { x?: number; y?: number; z?: number; fx?: number; fy?: number; fz?: number } = { x: 5, y: 5, z: 5 };
const freeHold = neuralArrangementHold();
freeHold.beforeMove([free], true); move(free, 0, 0, 0);
let seen: unknown[] = [];
freeHold.save(() => { seen = [free.x, free.fx, free.fy, free.fz]; });
assert.deepEqual(seen, [5, undefined, undefined, undefined], 'the saved placement keeps a free node free');
assert.deepEqual([free.x, free.fx], [0, 0]);

console.log('neuralArrangementHold: ok');
