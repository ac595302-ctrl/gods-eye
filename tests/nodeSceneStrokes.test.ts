import assert from 'node:assert/strict';
import { nodeSceneSpecSchema } from '../src/shared/nodeSceneSpec';
import { buildSceneFromSpec } from '../src/components/nodeEngine/buildSceneFromSpec';
import { sceneCount } from '../src/components/nodeEngine/nodeScene';
import * as THREE from 'three';
import { MAX_CHAINED, chainAlongLine, strokeCurves, strokeTubeMesh, tubeCentreSegments, tubeSegments } from '../src/features/neural-map/ui/strokeTubes';

// Strokes give the model drawn lines (cables, struts, outlines, flows) beside sampled parts.
const base = { version: 1, title: 'Suspension span', summary: 'A deck hung from two cables.', space: 'object', basis: { kind: 'illustration', note: 'Illustration only.' },
  groups: [{ id: 'deck', label: 'Deck', color: '#8899aa' }, { id: 'cable', label: 'Cables', color: '#d9aa61' }],
  parts: [{ id: 'deck', label: 'Deck', group: 'deck', shape: 'box', size: [10, .3, 2], at: [0, 0, 0], count: 400, details: [] }],
  points: [], links: [], arrangements: [{ id: 'built', label: 'Built', description: 'As built, metres.', axes: [{ label: 'Metres' }], layout: 'as-built' }] };
const old = nodeSceneSpecSchema.parse(base);
assert.equal('strokes' in old, false, 'a spec without strokes parses to identical JSON (saved constructs keep their identity)');

const withStrokes = nodeSceneSpecSchema.parse({ ...base, strokes: [
  { id: 'main-cable', label: 'Main cable', group: 'cable', path: [[-5, 3, 1], [0, 1, 1], [5, 3, 1]], details: [] },
  { id: 'ring', label: 'Ring', group: 'cable', path: [[0, 4, 0], [1, 4, 0], [1, 5, 0]], closed: true, details: [] }] });
const scene = buildSceneFromSpec(withStrokes);
assert.equal(sceneCount(scene), 400 + 3 + 3, 'each stroke vertex is one node');
const links = Array.from(scene.formations[0].links || scene.links || []);
assert.equal(links.length / 2, 2 + 3, 'open stroke: 2 segments; closed triangle: 3');
const first = 400; // stroke vertices follow the sampled part
assert.deepEqual(links.slice(0, 4), [first, first + 1, first + 1, first + 2]);
assert.deepEqual(Array.from(scene.formations[0].positions.slice(first * 3, first * 3 + 3)).length, 3);

// Each stroke part says it is a drawn line (and whether it closes), so a solid construct can draw it as a tube.
assert.deepEqual(scene.cloud!.parts.filter(part => part.stroke).map(part => [part.id, part.stroke!.closed]), [['main-cable', false], ['ring', true]]);
assert.equal(scene.cloud!.parts.find(part => part.id === 'deck#0')?.stroke, undefined, 'sampled parts are not strokes');

// Tubes (owner capture NM-03, 25 Nov 2026: wire glasses and brows read as beads on a hairline).
const solid = buildSceneFromSpec(nodeSceneSpecSchema.parse({ ...base, strokes: [
  { id: 'rim', label: 'Rim', group: 'cable', path: Array.from({ length: 24 }, (_, i) => [Math.cos(i / 24 * Math.PI * 2) * 2, 2 + Math.sin(i / 24 * Math.PI * 2), 1]), closed: true, details: [] },
  { id: 'brow', label: 'Brow', group: 'cable', path: [[-2, 4, 1], [-2, 4, 1], [0, 4.4, 1], [2, 4, 1]], details: [] },
  { id: 'dot', label: 'Repeated vertex', group: 'cable', path: [[3, 3, 3], [3, 3, 3]], details: [] }] }));
const formation = solid.formations[0], drawn = sceneCount(solid);
const curves = strokeCurves(solid, formation.positions, drawn, 100, () => .5, () => new THREE.Color('#d9aa61'));
assert.deepEqual(curves.map(curve => [solid.cloud!.parts[curve.part].id, curve.closed, curve.points.length]), [['rim', true, 24], ['brow', false, 3]],
  'a repeated vertex is dropped (the spline would divide by zero) and a stroke with one distinct point draws no tube');
const mesh = strokeTubeMesh(curves)!;
assert.ok(mesh.userData.strokeTubes && mesh.geometry.getAttribute('color').count === mesh.geometry.getAttribute('position').count, 'one mesh, coloured per vertex');
// The tube passes through every vertex and stays round: every tube vertex is one radius from the curve's centre line.
const centre = tubeCentreSegments(curves[0]), spline = new THREE.CatmullRomCurve3(curves[0].points, true, 'centripetal');
curves[0].points.forEach((vertex, i) => assert.ok(spline.getPoint(i / curves[0].points.length).distanceTo(vertex) < 1e-6, 'the curve runs through each vertex'));
assert.equal(centre.length / 6, tubeSegments(curves[0]), 'the hairline follows the tube centre, one segment per tube step');
const single = strokeTubeMesh([curves[1]])!, position = single.geometry.getAttribute('position'), brow = new THREE.CatmullRomCurve3(curves[1].points, false, 'centripetal');
const samples = Array.from({ length: 2000 }, (_, i) => brow.getPoint(i / 1999));
for (let index = 0; index < position.count; index += 7) {
  const vertex = new THREE.Vector3().fromBufferAttribute(position, index);
  const nearest = Math.min(...samples.map(point => point.distanceTo(vertex)));
  assert.ok(Math.abs(nearest - .5) < .02, `tube vertex ${index} sits one radius from the centre line (${nearest.toFixed(3)})`);
}
mesh.geometry.dispose(); single.geometry.dispose();
assert.equal(strokeTubeMesh([]), null, 'no strokes, no mesh');

// Path parts (thin wire rims, cables) are lines too: their dots come in level-of-detail order, so the renderer chains them
// along the route before drawing the tube (native capture on nov24y, 25 Nov 2026: path rims read as a chain of balls).
const rimPath = Array.from({ length: 41 }, (_, i) => [Math.cos(i / 40 * Math.PI * 2) * 2, 2 + Math.sin(i / 40 * Math.PI * 2), 1]);
const arcPath = Array.from({ length: 13 }, (_, i) => [-2 + i / 3, 4 + Math.sin(i / 12 * Math.PI) * .4, 1]);
const pathScene = buildSceneFromSpec(nodeSceneSpecSchema.parse({ ...base, parts: [...base.parts,
  { id: 'rim', label: 'Rim', group: 'cable', shape: 'path', size: [1, 1, 1], at: [0, 0, 0], count: 300, path: rimPath, details: [] },
  { id: 'arc', label: 'Brow arc', group: 'cable', shape: 'path', size: [1, 1, 1], at: [0, 0, 0], count: 120, path: arcPath, details: [] }] }));
assert.deepEqual(pathScene.cloud!.parts.filter(part => part.stroke).map(part => [part.label, part.stroke!.closed, part.stroke!.sampled]), [['Rim', true, true], ['Brow arc', false, true]],
  'a route that returns to its start is closed; sampled dots are marked');
const pathCurves = strokeCurves(pathScene, pathScene.formations[0].positions, sceneCount(pathScene), 1, () => .05, () => new THREE.Color('#888888'));
assert.equal(pathCurves.length, 2);
for (const curve of pathCurves) {
  const steps = curve.points.slice(1).map((point, index) => point.distanceTo(curve.points[index]));
  assert.ok(Math.max(...steps) < 3 * Math.min(...steps) + 1e-9, `${pathScene.cloud!.parts[curve.part].label}: chained in route order (no jumps across the line)`);
}
const arcCurve = pathCurves.find(curve => !curve.closed)!, ends = [arcCurve.points[0].x, arcCurve.points.at(-1)!.x].sort((a, b) => a - b);
const xs = arcCurve.points.map(point => point.x);
assert.deepEqual(ends, [Math.min(...xs), Math.max(...xs)], 'an open path chains from one end to the other (scenes are fitted to the view, so compare with its own extremes)');
assert.deepEqual(chainAlongLine([0, 1, 2, 3], [0, 0, 0, 1, 0, 0, 2, 0, 0, 50, 0, 0]), null, 'dots that do not trace one clear line get no tube');
assert.equal(MAX_CHAINED >= 300, true);

// Validation: unknown group, duplicate id, and the node budget all include strokes.
assert.throws(() => nodeSceneSpecSchema.parse({ ...base, strokes: [{ id: 'x', label: 'X', group: 'nope', path: [[0, 0, 0], [1, 1, 1]], details: [] }] }), /group that does not exist/);
assert.throws(() => nodeSceneSpecSchema.parse({ ...base, strokes: [{ id: 'deck', label: 'Dup', group: 'cable', path: [[0, 0, 0], [1, 1, 1]], details: [] }] }), /used twice/);
assert.throws(() => nodeSceneSpecSchema.parse({ ...base, strokes: [{ id: 's', label: 'S', group: 'cable', path: [[0, 0, 0]], details: [] }] }));
console.log('nodeSceneStrokes ok');
