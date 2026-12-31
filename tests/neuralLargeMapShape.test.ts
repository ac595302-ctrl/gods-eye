import assert from 'node:assert/strict';
import * as d3 from 'd3-force-3d';
// The library's types do not model 3D simulations with string ids; the test drives it as the app's graph library does.
const { forceSimulation, forceLink, forceManyBody, forceCenter } = d3 as unknown as Record<string, (...args: any[]) => any>;
import { applyLayoutSpacing } from '../src/features/neural-map/ui/neuralLayoutSpacing';
import { crowdedSmallestPx, CROWDED_SMALLEST_PX, CROWDED_SMALLEST_PX_LARGE } from '../src/features/neural-map/ui/neuralNodeTokens';

// 18 Dec 2026 (owner: "this map looks still super ugly when expanded out and is NOT SPREAD OUT LIKE A SECOND
// BRAIN/NEURONS NOR READABLE"). A synthetic large map shaped like the owner's: 940 records, about half with no link.
// Before: the loose records made a sphere about 3.4 times wider than the linked network, so Fit showed the network as
// a speck, and the whole map was round on a stage three times wider than high.
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const nodes: Array<{ id: string; val: number; entity: { type: string }; x?: number; y?: number; z?: number }> = [], links: Array<{ source: string; target: string }> = [];
for (let i = 0; i < 10; i++) nodes.push({ id: 'h' + i, val: 1, entity: { type: 'topic' } });
for (let i = 0; i < 60; i++) nodes.push({ id: 'e' + i, val: 1, entity: { type: 'person' } });
for (let i = 0; i < 870; i++) nodes.push({ id: 'd' + i, val: 1, entity: { type: 'document' } });
for (let i = 0; i < 60; i++) links.push({ source: 'e' + i, target: 'h' + (i % 10) });
for (let i = 0; i < 520; i++) links.push({ source: 'd' + Math.floor(rnd() * 380), target: rnd() < .55 ? 'h' + Math.floor(rnd() * 10) : 'e' + Math.floor(rnd() * 60) });
const linked = new Set(links.flatMap(link => [link.source, link.target]));
const simulation = forceSimulation(nodes, 3).force('link', forceLink(links.map(link => ({ ...link }))).id((node: { id: string }) => node.id)).force('charge', forceManyBody()).force('center', forceCenter()).alphaDecay(0.08).velocityDecay(0.42).stop();
const graph = { d3Force(name: string, force?: unknown) { if (arguments.length > 1) { simulation.force(name, force as never); return graph; } return simulation.force(name); } };
const aspect = 3.1;
applyLayoutSpacing(graph as never, true, links, () => ({ direction: { x: 0, y: 0, z: -1 }, target: { x: 0, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 }, aspect }));
for (let i = 0; i < 110; i++) simulation.tick();
const extent = (list: typeof nodes) => { const xs = list.map(node => node.x!), ys = list.map(node => node.y!); return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }; };
const all = extent(nodes), network = extent(nodes.filter(node => linked.has(node.id)));
assert.ok(all.w / all.h > 2.2, `a wide stage gets a wide map (width/height ${(all.w / all.h).toFixed(2)})`);
assert.ok(network.w / all.w > 0.3, `the linked network keeps a readable share of the fitted width (${(network.w / all.w).toFixed(2)})`);
const center = { x: nodes.filter(node => linked.has(node.id)).reduce((sum, node) => sum + node.x!, 0) / linked.size, y: nodes.filter(node => linked.has(node.id)).reduce((sum, node) => sum + node.y!, 0) / linked.size };
const insideNetwork = nodes.filter(node => !linked.has(node.id) && Math.abs(node.x! - center.x) < network.w * 0.3 && Math.abs(node.y! - center.y) < network.h * 0.3).length;
assert.ok(insideNetwork <= 5, `loose records keep out of the network (${insideNetwork} inside its middle)`);

// Crowded tokens: a large map may shrink to small dots at Fit; a small map keeps its larger floor; a sparse view keeps
// the full size.
const dense = new Float32Array(2000 * 2); for (let i = 0; i < 2000; i++) { dense[i * 2] = 400 + (i % 50) * 4; dense[i * 2 + 1] = 200 + Math.floor(i / 50) * 4; }
assert.equal(crowdedSmallestPx(dense, 2000, 8, CROWDED_SMALLEST_PX_LARGE), CROWDED_SMALLEST_PX_LARGE);
assert.equal(crowdedSmallestPx(dense, 2000), CROWDED_SMALLEST_PX);
const sparse = new Float32Array(20 * 2); for (let i = 0; i < 20; i++) { sparse[i * 2] = i * 70; sparse[i * 2 + 1] = 300; }
assert.equal(crowdedSmallestPx(sparse, 20, 8, CROWDED_SMALLEST_PX_LARGE), 8);
console.log('Large Neural Map shape: wide on a wide stage, network not dwarfed, loose records outside, dots when crowded passed.');
