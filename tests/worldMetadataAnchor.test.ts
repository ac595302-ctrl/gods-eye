import assert from 'node:assert/strict';
import { sourceMetadataAnchor } from '../src/shared/worldMetadataAnchor';
import { sourceMetadataAnchor as serverAnchor } from '../src/features/world-map/server/memory';
import { coordinatesFromMetadata } from '../src/features/world-map/ui/memoryCoordinates';
assert.equal(serverAnchor, sourceMetadataAnchor, 'search and server coverage share one resolver');
const cases: Array<[
    unknown,
    string,
    {
        lat: number;
        lng: number;
    } | null
]> = [
    [{ lat: 0, lng: 0 }, 'located', { lat: 0, lng: 0 }],
    [{ locations: [{ lat: 1, lng: 2 }, { lat: 1, lng: 2 }] }, 'located', { lat: 1, lng: 2 }],
    [{ lat: 1, latitude: 2, lng: 3 }, 'ambiguous', null],
    [[{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }], 'ambiguous', null],
    [{ lat: '', lng: 0 }, 'invalid', null],
    [{ locations: [{ lat: false, lng: 0 }, { lat: 1, lng: 2 }] }, 'invalid', null],
    [{ properties: { coordinates: [-97, 30] } }, 'located', { lat: 30, lng: -97 }],
    [{ label: 'London' }, 'unlocated', null],
];
for (const [metadata, state, coordinate] of cases) {
    const anchor = sourceMetadataAnchor(metadata);
    assert.equal(anchor.state, state);
    assert.deepEqual(anchor.coordinate, coordinate);
    assert.deepEqual(coordinatesFromMetadata(metadata), coordinate);
}
const circular: any = {};
circular.location = circular;
assert.equal(sourceMetadataAnchor(circular).state, 'invalid', 'cyclic metadata is bounded');
console.log('World search/coverage coordinate agreement, ambiguity, invalidity and zero passed.');
