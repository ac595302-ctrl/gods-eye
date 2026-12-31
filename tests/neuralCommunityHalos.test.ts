import assert from 'node:assert/strict';
import { followDrawnFrames, haloGeometry } from '../src/features/neural-map/ui/NeuralCommunityHalos';

// Halos are a view of the detected communities: centre of the members, their 85th-percentile
// spread, and strength from the measured link density. Nothing is invented for unplaced nodes.
const nodes = [
  ...Array.from({ length: 10 }, (_, i) => ({ id: 'a' + i, x: 100 + Math.cos(i) * 20, y: Math.sin(i) * 20, z: 0 })),
  ...Array.from({ length: 6 }, (_, i) => ({ id: 'b' + i, x: -200 + i * 10, y: 50, z: 10 })),
  { id: 'c0' }, { id: 'c1' }, { id: 'c2' }, // not laid out yet
];
const halos = haloGeometry([
  { id: 'A', nodeIds: nodes.filter(n => String(n.id).startsWith('a')).map(n => n.id), density: 0.9, color: '#88aaff' },
  { id: 'B', nodeIds: nodes.filter(n => String(n.id).startsWith('b')).map(n => n.id), density: 0.1, color: '#ffaa66' },
  { id: 'C', nodeIds: ['c0', 'c1', 'c2'], density: 1, color: '#ffffff' },
  { id: 'D', nodeIds: ['a0', 'a1'], density: 1, color: '#ffffff' },
], nodes);
assert.deepEqual(halos.map(h => h.id), ['A', 'B'], 'communities without three placed members get no halo');
const [a, b] = halos;
assert.ok(Math.abs(a.centre.x - 100) < 5 && Math.abs(a.centre.y) < 5, 'centred on its members');
assert.ok(a.radius > 10 && a.radius < 25, `radius follows the members' spread (${a.radius})`);
assert.ok(a.strength > b.strength, 'a denser community glows more');
assert.ok(b.radius >= 8, 'a minimum radius keeps tight communities visible');
assert.equal(a.members, 10);
console.log('neuralCommunityHalos ok');

// Communities come from evidence-weighted links; unweighted/generic links make none.
const { deriveHaloCommunities } = await import('../src/features/neural-map/ui/neuralCommunityDetection');
const node = (id: string) => ({ id, name: id, type: 'person', entity: { id, type: 'person', name: id } });
const link = (source: string, target: string) => ({ source, target, label: 'mentions', connection: { relationType: 'mentions', confidence: .8, metadata: {} } });
const groupA = ['a1', 'a2', 'a3', 'a4', 'a5'], groupB = ['b1', 'b2', 'b3', 'b4'];
const links = [...groupA.flatMap((x, i) => groupA.slice(i + 1).map(y => link(x, y))), ...groupB.flatMap((x, i) => groupB.slice(i + 1).map(y => link(x, y))), link('a1', 'b1')];
const found = deriveHaloCommunities({ nodes: [...groupA, ...groupB].map(node), links } as any);
assert.equal(found.length, 2, `two dense groups become two communities (${JSON.stringify(found.map(c => c.nodeIds))})`);
// The existing detection may leave a bridging node out; each community stays inside its own group.
assert.ok(found.every(c => c.nodeIds.length >= 3));
assert.ok(found.some(c => c.nodeIds.every(id => id.startsWith('a'))) && found.some(c => c.nodeIds.every(id => id.startsWith('b'))), 'one community per group, never mixed');
assert.ok(found.every(c => c.density > 0.9), 'fully linked groups are dense');
const generic = deriveHaloCommunities({ nodes: [...groupA].map(node), links: groupA.slice(1).map(y => ({ source: 'a1', target: y, label: 'related_to', connection: { relationType: 'related_to', metadata: {} } })) } as any);
assert.equal(generic.length, 0, 'unassessed generic links do not create a community');
console.log('deriveHaloCommunities ok');

// Pass 5 (5 Dec 2026): a cluster is named after its most-linked subject, never a source document, with its member count.
const { communityName, namedCommunities, wrapWords } = await import('../src/features/neural-map/ui/neuralCommunityNames');
const named = new Map([
  ['t1', { id: 't1', val: 9, type: 'document', caption: 'A long article title about the port strike' }],
  ['t2', { id: 't2', val: 6, type: 'topic', caption: 'Port  strikes' }],
  ['t3', { id: 't3', val: 4, type: 'person', caption: 'Synthetic Person' }],
  ['t4', { id: 't4', val: 2, type: 'document', caption: 'Another source' }],
]);
assert.equal(communityName(['t1', 't2', 't3', 't4'], named), 'Port strikes · 4 records', 'the most-linked subject names the group, not the source');
assert.equal(communityName(['t1', 't4'], named), '2 records', 'with no subject, the count alone');
const sizes = [3, 12, 5, 7, 40, 6, 9, 8, 11, 10, 13, 14].map((members, index) => ({ id: 'c' + index, members }));
const chosen = namedCommunities(sizes);
assert.equal(chosen.length, 10);
assert.ok(chosen.every(c => c.members >= 5) && chosen[0].members === 40, 'the ten largest groups of five or more');
// Whole words only: no word is split or cut, and a word wider than a line keeps its own line.
const measure = (value: string) => value.length * 7;
const wrapped = wrapWords('Port strikes in Rotterdam and Antwerpen · 14 records', 120, measure);
assert.equal(wrapped.join(' '), 'Port strikes in Rotterdam and Antwerpen · 14 records');
assert.ok(wrapped.every(line => measure(line) <= 120 || !line.includes(' ')));
assert.deepEqual(wrapWords('Supercalifragilisticexpialidocious', 50, measure), ['Supercalifragilisticexpialidocious']);
console.log('communityName ok');

// A map at rest starts no timer: drawn frames ask for one update per interval, and an update alone asks for nothing.
let updates = 0; const follower = followDrawnFrames(() => { updates += 1; }, 60);
follower.now(); await new Promise(resolve => setTimeout(resolve, 150)); assert.equal(updates, 1, 'nothing runs while the map draws nothing');
for (let at = 0; at < 10; at += 1) { follower.drawn(); await new Promise(resolve => setTimeout(resolve, 16)); }
await new Promise(resolve => setTimeout(resolve, 100)); assert.ok(updates >= 3 && updates <= 6, `a moving map is followed at the interval (${updates})`);
const settled = updates; await new Promise(resolve => setTimeout(resolve, 200)); assert.equal(updates, settled, 'and then it rests');
follower.drawn(); follower.stop(); await new Promise(resolve => setTimeout(resolve, 100)); assert.equal(updates, settled, 'a closed layer updates nothing');
console.log('Halos follow a moving map and leave a map at rest alone.');

// A record's name makes room for a cluster's name: the box is read at the moment of placing, and its going is told too.
const { clusterNameBoxes } = await import('../src/features/neural-map/ui/neuralCommunityNames'), { placeNeuralLabels } = await import('../src/features/neural-map/ui/neuralLabelPlacement');
const mapCamera = {}, told: object[] = []; let at = 300; const leave = clusterNameBoxes.subscribe(camera => { told.push(camera); });
assert.deepEqual(clusterNameBoxes.read(mapCamera), []); clusterNameBoxes.set(mapCamera, () => [{ x: at, y: 214, width: 160, height: 26 }]);
const record = [{ id: 'r', x: 380, y: 200, radius: 12, width: 90, height: 30 }], place = () => placeNeuralLabels(record, 800, 600, clusterNameBoxes.read(mapCamera))[0];
assert.notEqual(place().slot, 2, 'under the record is the cluster name'); at = 600; assert.equal(place().slot, 2, 'free again when the cluster name moved');
clusterNameBoxes.set(mapCamera); assert.deepEqual(clusterNameBoxes.read(mapCamera), []); leave(); clusterNameBoxes.set(mapCamera, () => []); assert.equal(told.length, 2);
console.log('Record names make room for cluster names.');
