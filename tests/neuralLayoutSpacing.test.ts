import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NAME_ROOM, everyOtherStep, looseOutsideForce, nameRoom, projectedNameClearance, spacedLinkDistance, viewPlaneForce } from '../src/features/neural-map/ui/neuralLayoutSpacing';
import { tokenRadius } from '../src/features/neural-map/ui/neuralNodeTokens';

// Owner, 6 Dec 2026: "always better position the nodes to be legible". Synthetic records only.

test('a record with many links holds them on a ring wide enough for every token and its name', () => {
  const links = Array.from({ length: 30 }, (_, i) => ({ source: 'hub', target: `leaf-${i}` }));
  const distance = spacedLinkDistance(links)(links[0]);
  const needed = 30 * 2 * (tokenRadius(1) + NAME_ROOM);
  assert.ok(2 * Math.PI * distance >= needed, `ring ${Math.round(2 * Math.PI * distance)} is shorter than ${Math.round(needed)}`);
  // A plain pair keeps the ordinary length; a busy hub does not stretch links elsewhere.
  const pair = spacedLinkDistance([...links, { source: 'a', target: 'b' }]);
  assert.ok(pair({ source: 'a', target: 'b' }) < distance / 2);
  // Ends can be ids or the node objects the layout puts in their place.
  assert.equal(pair({ source: { id: 'hub' }, target: { id: 'leaf-3' } }), distance);
});

test('the layout leans toward the plane the camera faces, without moving records across it', () => {
  const node = { x: 5, y: -3, z: 80, vx: 0, vy: 0, vz: 0 };
  const force = viewPlaneForce(() => ({ direction: { x: 0, y: 0, z: -1 } }));
  force.initialize?.([node, ...Array.from({ length: 4 }, () => ({ x: 5, y: -3, z: 0, vx: 0, vy: 0, vz: 0 }))]);
  force(1);
  assert.ok(node.vz < 0, 'a record in front of the others is pulled back toward their plane');
  assert.equal(node.vx, 0);
  assert.equal(node.vy, 0);
  const still = { x: 1, y: 1, z: 1, vx: 0, vy: 0, vz: 0 };
  const off = viewPlaneForce(() => null);
  off.initialize?.([still]);
  off(1);
  assert.deepEqual([still.vx, still.vy, still.vz], [0, 0, 0], 'without a camera nothing moves');
});

test('a record with no links is pushed out of the linked records, and linked ones are left alone', () => {
  const ring = Array.from({ length: 8 }, (_, i) => ({ id: `leaf-${i}`, x: 100 * Math.cos(i), y: 100 * Math.sin(i), z: 0, vx: 0, vy: 0, vz: 0 }));
  const hub = { id: 'hub', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  const loose = { id: 'loose', x: 20, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  const far = { id: 'far', x: 400, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  const force = looseOutsideForce(ring.map((leaf) => ({ source: 'hub', target: leaf.id })));
  force.initialize?.([hub, ...ring, loose, far]);
  force(1);
  assert.ok(loose.vx > 0, 'the loose record inside the ring moves outward');
  assert.equal(far.vx, 0, 'a loose record already outside stays where it is');
  assert.equal(hub.vx + ring.reduce((sum, leaf) => sum + Math.abs(leaf.vx), 0), 0);
});

test('the map keeps depth: only depth past a share of its spread is pulled back (16 Dec 2026)', () => {
  const view = () => ({ direction: { x: 0, y: 0, z: -1 } });
  const wide = [{ x: 100, y: 0, z: 0 }, { x: -100, y: 0, z: 0 }, { x: 0, y: 100, z: 0 }, { x: 0, y: -100, z: 0 }].map(at => ({ ...at, vx: 0, vy: 0, vz: 0 }));
  const near = { x: 0, y: 0, z: 40, vx: 0, vy: 0, vz: 0 }, far = { x: 0, y: 0, z: 400, vx: 0, vy: 0, vz: 0 };
  const force = viewPlaneForce(view);
  force.initialize?.([...wide, near, far]);
  force(1);
  assert.equal(near.vz, 0, 'a record within the depth band keeps its depth');
  assert.ok(far.vz < 0, 'a record far in front is pulled back toward the band');
});
test('a wide view pulls records toward its horizontal line, so the map uses the width', () => {
  const node = { x: 0, y: 50, z: 0, vx: 0, vy: 0, vz: 0 };
  const force = viewPlaneForce(() => ({ direction: { x: 0, y: 0, z: -1 }, up: { x: 0, y: 1, z: 0 }, aspect: 2.2 }));
  force.initialize?.([node, ...Array.from({ length: 4 }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }))]);
  force(1);
  assert.ok(node.vy < 0, 'a record above the line is pulled down');
  const square = { x: 0, y: 50, z: 0, vx: 0, vy: 0, vz: 0 };
  const even = viewPlaneForce(() => ({ direction: { x: 0, y: 0, z: -1 }, up: { x: 0, y: 1, z: 0 }, aspect: 1 }));
  even.initialize?.([square, ...Array.from({ length: 4 }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }))]);
  even(1);
  assert.equal(square.vy, 0, 'a square view leaves the height as it is');
  // 16 Dec 2026: a map as wide as the stage keeps height up to its width over the aspect; only height past it is pulled.
  const wideView = viewPlaneForce(() => ({ direction: { x: 0, y: 0, z: -1 }, up: { x: 0, y: 1, z: 0 }, aspect: 2 }));
  const row = [-400, -200, 200, 400].map(x => ({ x, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }));
  const inBand = { x: 0, y: 100, z: 0, vx: 0, vy: 0, vz: 0 }, tall = { x: 0, y: 400, z: 0, vx: 0, vy: 0, vz: 0 };
  wideView.initialize?.([...row, inBand, tall]);
  wideView(1);
  assert.equal(inBand.vy, 0, 'height within width / aspect stays');
  assert.ok(tall.vy < 0, 'height past width / aspect is pulled down');
});

test('the map keeps its height and depth wherever it sits: the shape is measured from its own middle (19 Dec 2026)', () => {
  // Fit aims the camera above the map. Measured from that point, every record was too low and the map became a line.
  const places = [[-400, 60, 20], [-200, -90, -60], [0, 150, 120], [200, -150, -40], [400, 30, -90], [60, 700, 900]];
  const pulls = (dy: number, dz: number) => {
    const nodes = places.map(([x, y, z]) => ({ x, y: y + dy, z: z + dz, vx: 0, vy: 0, vz: 0 }));
    const force = viewPlaneForce(() => ({ direction: { x: 0, y: 0, z: -1 }, up: { x: 0, y: 1, z: 0 }, aspect: 2 }));
    force.initialize?.(nodes); force(1);
    return nodes.map(node => [node.vx, node.vy, node.vz].map(value => Math.round(value * 1e6) / 1e6 + 0));
  };
  const centred = pulls(0, 0);
  assert.ok(centred.some(([, vy]) => vy !== 0) && centred.some(([, vy]) => vy === 0), 'only the records past the band move');
  assert.deepEqual(pulls(-300, 0), centred, 'a map below the point the camera looks at keeps its height');
  assert.deepEqual(pulls(0, 500), centred, 'a map in front of that point keeps its depth');
});

test('a large map runs its collision pass on every other step, with the layout\'s own arguments', () => {
  const calls: number[] = [];
  let seen: unknown[] = [];
  const inner = Object.assign((alpha: number) => { calls.push(alpha); }, { initialize: (...args: unknown[]) => { seen = args; } });
  const thinned = everyOtherStep(inner, 2);
  const random = () => 0.5;
  thinned.initialize?.([], random, 3);
  for (const alpha of [1, 0.9, 0.8, 0.7, 0.6]) thinned(alpha);
  assert.deepEqual(calls, [1, 0.8, 0.6]);
  assert.deepEqual(seen, [[], random, 3], 'the random source and the number of dimensions reach the force');
});

test('a subject keeps more room than a source, so its name beside it has space', () => {
  const subject = nameRoom({ entity: { type: 'organization' } } as never), source = nameRoom({ entity: { type: 'document' } } as never);
  assert.ok(subject > NAME_ROOM && source < NAME_ROOM, `subject ${subject}, source ${source}`);
  assert.equal(nameRoom({} as never), subject, 'a record of unknown type is treated as a subject');
});


test('projected clearance separates overlapping names across depth without flattening the layout', () => {
  const near = {x:0,y:0,z:200,vx:0,vy:0,vz:0};
  const far = {x:4,y:5,z:-200,vx:0,vy:0,vz:0};
  const clear = {x:400,y:0,z:0,vx:0,vy:0,vz:0};
  const force = projectedNameClearance(() => ({direction:{x:0,y:0,z:-1},up:{x:0,y:1,z:0}}),false);
  force.initialize?.([near,far,clear]);
  force(1);
  assert.ok(Math.hypot(near.x+near.vx-far.x-far.vx,near.y+near.vy-far.y-far.vy)>Math.hypot(4,5));
  assert.equal(near.vz,0);assert.equal(far.vz,0);
  assert.deepEqual([clear.vx,clear.vy,clear.vz],[0,0,0]);
  assert.ok(Math.abs(near.vx+far.vx)<1e-8&&Math.abs(near.vy+far.vy)<1e-8,'no camera-aligned drift of the group');
});
