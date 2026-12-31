import assert from 'node:assert/strict';
import { sourceGeography } from '../src/features/analytics/ui/sourceGeography';
import { sourcePoints } from '../src/features/analytics/ui/sourceLandPoints';

/** Analytics shows a table's rows on the land when its columns give each row a position (owner, 28 Nov 2026: format to
 * the located standard). Columns are found by header and checked against values; a kind column picks World Map's model
 * only when its values are that vocabulary; rows without a position are counted, never placed at 0, 0. Made-up rows. */

const plants = sourceGeography(['Plant name', 'primary_fuel', 'capacity_mw', 'Latitude', 'Longitude'], [
  ['Fixture Bay', 'Gas', '3,653', 29.48, -95.63], ['Fixture Ridge', 'Coal', 1800, '29.9', '-96.2'], ['Fixture Plains', 'Wind', 250, 30.4, -97.1], ['No position', 'Solar', 12, '', ''],
]);
assert.deepEqual(plants, { lat: 3, lng: 4, label: 0, kind: 1, size: 2, models: 'power-plants', placed: 3, unplaced: 1 });
const points = sourcePoints('src-1', ['Plant name', 'primary_fuel', 'capacity_mw', 'Latitude', 'Longitude'], [
  { id: 'u1', location: 'Row 2', values: ['Fixture Bay', 'Gas', '3,653', 29.48, -95.63] }, { id: 'u2', location: 'Row 5', values: ['No position', 'Solar', 12, '', ''] },
], plants!);
assert.equal(points.length, 1, 'a row without a position is not placed');
assert.deepEqual([points[0].label, points[0].size, points[0].model?.key, points[0].ref], ['Fixture Bay', 3653, 'power_gas', { kind: 'observation', id: 'src-1:u1' }]);
assert.deepEqual(points[0].details[0], ['Source row', 'Row 2']);

// Any other vocabulary: pins, sized by a numeric column when there is one.
const sites = sourceGeography(['site', 'type', 'lat', 'lon'], [['A', 'warehouse', 10, 20], ['B', 'office', -5, 120]]);
assert.equal(sites?.models, null);
assert.equal(sourcePoints('s', ['site', 'type', 'lat', 'lon'], [{ id: 'a', location: 'Row 2', values: ['A', 'warehouse', 10, 20] }], sites!)[0].model, null);
// Airport types get the airport models.
assert.equal(sourceGeography(['name', 'type', 'latitude_deg', 'longitude_deg'], [['X', 'large_airport', 1, 2], ['Y', 'heliport', 3, 4]])?.models, 'airports');

// Not a position: a 'lat' column of words, values out of range, or no longitude at all.
assert.equal(sourceGeography(['lat', 'lng'], [['north', 'east'], ['south', 'west']]), null);
assert.equal(sourceGeography(['lat', 'lng'], [[120, 10], [130, 20]]), null, 'latitudes beyond 90 are not latitudes');
assert.equal(sourceGeography(['name', 'latitude'], [['A', 10]]), null);
console.log('Analytics source geography: position columns by header and value, kind models only for their vocabulary, unplaced rows counted.');
