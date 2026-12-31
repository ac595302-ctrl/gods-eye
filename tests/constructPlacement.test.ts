import assert from 'node:assert/strict';
import { constructLayerId, constructPlacementLayer, constructSourcePlaces, geocodeConstructPlace } from '../src/features/neural-map/ui/constructPlacement';
import { memoryMapLayerSchema } from '../src/shared/memoryMapLayer';

// Constructs on World Map (owner, 20 Nov 2026): placed only at a source record's recorded place or at an
// operator-chosen geocoded place, retained as one World Map layer per construct.
const sourcePlace = { label: 'Kyiv', lat: 50.45, lng: 30.52, basis: 'source-record' as const, detail: 'Recorded place of a source record', sourceRecordId: 'rec-1' };
const layer = constructPlacementLayer({ recordId: 'construct:abc/1', title: 'Bridge model', place: sourcePlace, now: new Date('2026-11-21T00:00:00Z') });
assert.ok(memoryMapLayerSchema.safeParse(layer).success, 'a valid World Map layer');
assert.equal(layer.id, constructLayerId('construct:abc/1'), 'the layer ID is derived from the construct record');
assert.equal(constructPlacementLayer({ recordId: 'construct:abc/1', title: 'Renamed', place: sourcePlace }).id, layer.id, 'placing again revises the same layer');
assert.equal(layer.placements.length, 1);
assert.equal(layer.placements[0].type, 'construct');
assert.match(layer.placements[0].basis, /source record's recorded place: Kyiv/);
const operator = constructPlacementLayer({ recordId: 'c2', title: 'Duck', place: { label: 'Austin, Texas', lat: 30.27, lng: -97.74, basis: 'operator-geocoded', detail: 'Austin' } });
assert.match(operator.placements[0].basis, /operator at a geocoded place/, 'an operator choice is labelled as a choice, not evidence');
assert.equal(layer.placements[0].sourceRecordId, 'rec-1', 'a placement at a source record\'s place keeps that record\'s id (the citation)');
assert.equal(operator.placements[0].sourceRecordId, undefined, 'an operator-geocoded place cites no record');
assert.ok(memoryMapLayerSchema.safeParse({ ...layer, placements: [{ ...layer.placements[0], sourceRecordId: undefined }] }).success, 'older layers without the field still read');
const region = constructPlacementLayer({ recordId: 'c3', title: 'Region', place: { ...sourcePlace, approximate: true } });
assert.equal(region.placements[0].approximate, true);
assert.match(region.placements[0].basis, /region level/);

const fakeFetch = (async (url: string) => {
  if (String(url).startsWith('/api/geo/search')) return new Response(JSON.stringify({ results: [{ id: 1, label: 'Austin, Texas, USA', lat: 30.27, lng: -97.74, display_name: 'Austin, Travis County' }, { id: 2, label: 'Nowhere', lat: 'x', lng: 1 }, { id: 3, label: 'Bad', lat: 120, lng: 0 }] }));
  if (String(url) === '/api/world-memory/record-places') return new Response(JSON.stringify({ places: [{ id: 'rec-1', label: 'Kyiv', lat: 50.45, lng: 30.52, precision: 'city', needsReview: false }, { id: 'rec-2', label: 'Donbas', lat: 48, lng: 38, precision: 'region', needsReview: true }] }));
  return new Response('{}', { status: 404 });
}) as typeof fetch;
const geocoded = await geocodeConstructPlace('Austin', undefined, fakeFetch);
assert.deepEqual(geocoded.map((place) => place.label), ['Austin, Texas'], 'invalid coordinates are dropped; the label is the first two parts');
assert.equal(geocoded[0].basis, 'operator-geocoded');
assert.deepEqual(await geocodeConstructPlace('A', undefined, fakeFetch), [], 'a one-letter search does not call the geocoder');
const sources = await constructSourcePlaces(['rec-1', 'rec-2', 'rec-1'], undefined, fakeFetch);
assert.equal(sources.length, 2);
assert.equal(sources.find((place) => place.sourceRecordId === 'rec-2')?.approximate, true, 'a region-level place is approximate');
assert.equal(sources.find((place) => place.sourceRecordId === 'rec-2')?.needsReview, true);
assert.deepEqual(await constructSourcePlaces([], undefined, fakeFetch), [], 'no records, no read');
console.log('Constructs are placed on World Map only at sourced or operator-chosen places, one layer per construct.');
