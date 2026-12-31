import assert from 'node:assert/strict';
import { LAYER_COLORS, buildMemoryMapLayer } from '../src/shared/memoryMapLayer';
import { distinctLayerColors } from '../src/features/world-map/ui/useMemoryMapLayers';
import { layerColorFor, mapLayerFromGraph } from '../src/features/neural-map/ui/sendMapLayer';

// Three layers saved before each send chose a colour (all the first palette colour, as on the
// owner's profile): World Map shows them in three different colours; the records are unchanged.
const layer = (id: string, color?: string) => buildMemoryMapLayer({ id, name: 'Research map', scope: 'Neural Map view · 3 records', nodes: [{ id: 'n', label: 'N', type: 'place', metadata: { lat: 1, lng: 2 } }], links: [], color });
const saved = [layer('layer-a'), layer('layer-b'), layer('layer-c')];
assert.deepEqual(saved.map(row => row.color), [LAYER_COLORS[0], LAYER_COLORS[0], LAYER_COLORS[0]]);
const shown = distinctLayerColors(saved);
assert.equal(new Set(shown.map(row => row.color)).size, 3, 'each same-coloured layer gets its own display colour');
assert.equal(shown[0], saved[0], 'the first keeps its saved colour and object');
assert.deepEqual(saved.map(row => row.color), [LAYER_COLORS[0], LAYER_COLORS[0], LAYER_COLORS[0]], 'saved layers are not modified');
assert.deepEqual(distinctLayerColors([layer('x', '#123456'), layer('y', '#abcdef')]).map(row => row.color), ['#123456', '#abcdef'], 'distinct colours are kept');
// More layers than palette colours: the rest keep their own colour rather than fail.
const many = distinctLayerColors(Array.from({ length: LAYER_COLORS.length + 2 }, (_, index) => layer('m' + index)));
assert.equal(new Set(many.map(row => row.color)).size, LAYER_COLORS.length);

// New sends: a stable colour per workspace layer ID.
assert.equal(layerColorFor('layer-neural-a'), layerColorFor('layer-neural-a'));
assert.ok(LAYER_COLORS.includes(layerColorFor('layer-neural-b') as any));
const sent = mapLayerFromGraph({ name: 'Research map', scope: 's', nodes: [{ id: 'n', name: 'N', entity: { metadata: { lat: 1, lng: 2 } } }], links: [], id: 'layer-neural-ws2' });
assert.equal(sent.color, layerColorFor('layer-neural-ws2'));
console.log('memoryMapLayerColors ok');
