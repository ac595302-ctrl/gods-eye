import assert from 'node:assert/strict';
import { readLayersAhead } from '../src/features/world-map/ui/mapLayerReadAhead';
import { clearMapLayerSnapshots, MAP_LAYER_SNAPSHOT_MAX_AGE_MS, recallMapLayerSnapshot, rememberMapLayerSnapshot } from '../src/features/world-map/ui/useMapLayerRequest';

// Small public layers are read before they are switched on (owner, 22 Dec 2026: "All data layers load in instantly").
const at = Date.now(), asked: string[] = [], signal = new AbortController().signal, now = () => at;
const read = (async (id: string) => { asked.push(id); return { rows: [{ id: `${id}-1` }, { id: `${id}-2` }], payload: undefined }; }) as unknown as NonNullable<Parameters<typeof readLayersAhead>[2]>;

// Without a store (this runner has none) a layer that needs a key or keeps its answer in Memory was never used: not read.
assert.equal(await readLayersAhead({}, signal, read, now), 3);
assert.deepEqual(asked, ['earthquakes', 'threats', 'outages']);
assert.equal(recallMapLayerSnapshot('worldOutages\u0000', at)?.count, 2, 'the switch finds it under its own name');
assert.equal(recallMapLayerSnapshot('cyberC2\u0000', at), null);
// What is there, or on, is not asked for again.
asked.length = 0; assert.equal(await readLayersAhead({}, signal, read, now), 0);
clearMapLayerSnapshots(); rememberMapLayerSnapshot('threats\u0000', { rows: [] }, 0, at);
await readLayersAhead({ earthquakes: true }, signal, read, now); assert.deepEqual(asked, ['outages']);
// Half an hour later it is asked for once more.
asked.length = 0; const later = at + MAP_LAYER_SNAPSHOT_MAX_AGE_MS + 1; await readLayersAhead({}, signal, read, () => later); assert.deepEqual(asked, ['earthquakes', 'threats', 'outages']);
// A source that fails is silent and stops nothing; leaving the map stops the rest.
clearMapLayerSnapshots(); asked.length = 0;
const failing = (async (id: string) => { asked.push(id); if (id === 'earthquakes') throw Error('No answer'); return { rows: [], payload: undefined }; }) as unknown as typeof read;
await readLayersAhead({}, signal, failing, now); assert.deepEqual(asked, ['earthquakes', 'threats', 'outages']); assert.equal(recallMapLayerSnapshot('earthquakes\u0000', at), null);
clearMapLayerSnapshots(); asked.length = 0; const owner = new AbortController();
const leaving = (async (id: string) => { asked.push(id); owner.abort(); return { rows: [], payload: undefined }; }) as unknown as typeof read;
await readLayersAhead({}, owner.signal, leaving, now); assert.deepEqual(asked, ['earthquakes']); assert.equal(recallMapLayerSnapshot('earthquakes\u0000', at), null);
clearMapLayerSnapshots();
console.log('mapLayerReadAhead: ok');
