import assert from 'node:assert/strict';
import { decodeTerrain, locatedFrame, locatedLayerScene, pointFootprint, sceneBox, type TerrainGrid } from '../src/features/neural-map/ui/locatedLayerScene';
import { validateNodeScene, sceneNodeAt } from '../src/components/nodeEngine/nodeScene';

/** A World Map layer where it is (owner, 28 Nov 2026: terrain of the location and each plant as a model of its kind):
 * the ground is the measured grid, raised by a stated factor; the sea stays flat; each point's model stands on the
 * ground where its row says, is picked as that point, and carries a ring when edited; towns are named. Made-up rows and
 * ground. No network, no model. */

const columns = 20, rows = 16, box = { west: -96, south: 29, east: -95, north: 30 };
const metres = new Int16Array(columns * rows);
for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) metres[r * columns + c] = c < 3 ? -20 : 40 + c * 6 + r * 2; // a strip of sea on the west
const terrain: TerrainGrid = { ...box, columns, rows, zoom: 9, tiles: 4, missingTiles: 0, min: -20, max: 40 + 19 * 6 + 15 * 2, missing: -32768, metres, attribution: 'Fixture ground' };

// The browser answer decodes to the same grid.
const encoded = Buffer.from(metres.buffer).toString('base64');
const { metres: _m, ...rest } = terrain;
assert.deepEqual([...decodeTerrain({ ...rest, encoding: 'int16le-metres', metres: encoded }).metres], [...metres]);

const point = (id: string, kind: string, size: number, lat: number, lng: number, edit?: 'updated' | 'added' | 'deleted') => ({ id, label: id, kind, size, year: 2001, lat, lng, ...(edit ? { edit } : {}) });
const points = [point('P1', 'Gas', 1200, 29.5, -95.5), point('P2', 'Nuclear', 2500, 29.3, -95.2, 'updated'), point('P3', 'Solar', 50, 29.8, -95.7, 'deleted')];
const scene = locatedLayerScene({ layer: 'power-plants', rows: points as any, terrain, box, source: 'fixture', outlines: [{ id: 'TX', label: 'Texas', level: 'region', lines: [[[-96, 29.4], [-95, 29.4]]] }],
  towns: [{ id: 'geonames:1', label: 'Fixtureville', lat: 29.6, lng: -95.4, population: 90000 }, { id: 'geonames:2', label: 'Outside', lat: 35, lng: -90, population: 1e6 }] })!;
assert.deepEqual(validateNodeScene(scene), []);
assert.equal(scene.space, 'geo');
const land = scene.formations[0], frame = locatedFrame(box, terrain), count = land.positions.length / 3;
assert.ok(frame.raise > 1 && frame.raise <= 25, 'the ground is raised by a stated factor of at most 25');
assert.match(land.axes[2].label, new RegExp(`${frame.raise} times true`));

const nodesOf = (id: string) => { const out: number[] = []; for (let index = 0; index < count; index++) if (sceneNodeAt(scene, index).ref.id === id) out.push(index); return out; };
// Each point's model stands on the ground at its row's position and is picked as that point.
for (const row of points) {
  const nodes = nodesOf(`power-plants:${row.id}`);
  assert.ok(nodes.length > 20, `${row.id} is drawn as a model`);
  const [x, y, z] = frame.place(row.lng, row.lat);
  const lowest = Math.min(...nodes.map(index => land.positions[index * 3 + 2]));
  assert.ok(Math.abs(lowest - z) < .02, `${row.id} stands on the ground`);
  const cx = nodes.reduce((sum, index) => sum + land.positions[index * 3], 0) / nodes.length, cy = nodes.reduce((sum, index) => sum + land.positions[index * 3 + 1], 0) / nodes.length;
  assert.ok(Math.hypot(cx - x, cy - y) < pointFootprint(points.length), `${row.id} is where its row says`);
}
const ringed = scene.cloud!.parts.filter(part => part.id.endsWith(':ring')).map(part => part.id);
assert.deepEqual(ringed.sort(), ['P2:ring', 'P3:ring'], 'edited and removed points carry a ring');
assert.ok(scene.cloud!.parts.filter(part => part.id.startsWith('P3:') && !part.id.endsWith(':ring')).every(part => part.color === '#6d5a5a'), 'a removed point is drawn dim');
// The sea is flat at sea level; land follows the measured height.
const sea = nodesOf(scene.cloud!.parts.find(part => part.id === 'sea')!.ref.id).filter(index => scene.cloud!.parts[scene.cloud!.part[index]].id === 'sea');
assert.ok(sea.length > 0 && sea.every(index => land.positions[index * 3 + 2] === 0));
// Towns inside the box are named; a town outside is not drawn.
assert.deepEqual(scene.labels!.map(label => label.text), ['Fixtureville']);
assert.ok(scene.cloud!.parts.some(part => part.id === 'border:TX'));
// Kinds, not model parts, make the legend.
assert.deepEqual(scene.groups!.filter(group => group.id.startsWith('model:')).map(group => group.label).sort(), ['Gas power plant', 'Nuclear power plant', 'Solar plant']);
// Without ground the points still stand at height 0, and the scene says nothing about raising.
const flat = locatedLayerScene({ layer: 'power-plants', rows: points as any, terrain: null, box, source: 'fixture', outlines: [], towns: [] })!;
assert.equal(flat.formations[0].axes[2].label, 'Height');
// The box follows the points with a margin and is never a sliver.
const one = sceneBox([{ lat: 29.5, lng: -95.5 }], { west: -180, south: -90, east: 180, north: 90 });
assert.ok(one.east - one.west >= .25 && one.north - one.south >= .25);
console.log('Located layer scene: ground raised by a stated factor, sea flat, models standing where their rows say and picked as their points, edit rings, towns named, kinds in the legend.');
