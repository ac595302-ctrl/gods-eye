import assert from 'node:assert/strict';
import { MAP_LAYER_SNAPSHOT_MAX_AGE_MS, clearMapLayerSnapshots, recallMapLayerSnapshot, rememberMapLayerSnapshot } from '../src/features/world-map/ui/useMapLayerRequest';

// Turning a layer back on shows its last successful result at once. The snapshot store is
// bounded, keyed by layer and scope, and drops entries older than the allowed age.
clearMapLayerSnapshots();
const now = 1_000_000_000;
const region = 'aviation\u0000air3/22/-79';
rememberMapLayerSnapshot(region, 'legacy', 1, now);
rememberMapLayerSnapshot(region, 'correction', 1, now, now + 2);
rememberMapLayerSnapshot(region, 'slower response', 1, now, now + 1);
rememberMapLayerSnapshot(region, 'older snapshot', 1, now - 1, now + 3);
assert.equal(recallMapLayerSnapshot(region, now + 5)?.value, 'correction');
rememberMapLayerSnapshot(region, 'newer snapshot', 1, now + 1, now);
assert.equal(recallMapLayerSnapshot(region, now + 5)?.value, 'newer snapshot');
rememberMapLayerSnapshot('quakes\u0000', { rows: [1, 2] }, 2, now);
assert.deepEqual(recallMapLayerSnapshot('quakes\u0000', now + 1000)?.value, { rows: [1, 2] });
assert.equal(recallMapLayerSnapshot('quakes\u0000texas', now), null, 'another scope never borrows the snapshot');
assert.equal(recallMapLayerSnapshot('quakes\u0000', now + MAP_LAYER_SNAPSHOT_MAX_AGE_MS + 1), null, 'an old snapshot is dropped');
assert.equal(recallMapLayerSnapshot('quakes\u0000', now), null, 'and stays dropped');
rememberMapLayerSnapshot('sats\u0000', { elements: [] }, 0, now);
assert.ok(recallMapLayerSnapshot('sats\u0000', now + 2 * 3600_000 - 1, 2 * 3600_000), 'a slow-refresh layer may keep its snapshot longer');
for (let i = 0; i < 20; i++) rememberMapLayerSnapshot('layer' + i, i, 1, now);
assert.equal(recallMapLayerSnapshot('layer0', now), null, 'the oldest entries are evicted past the bound');
assert.equal(recallMapLayerSnapshot('layer19', now)?.value, 19);
clearMapLayerSnapshots();
console.log('mapLayerSnapshots ok');
