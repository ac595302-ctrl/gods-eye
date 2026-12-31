import assert from 'node:assert/strict';
import { pointExposure } from '../src/features/world-map/server/datasets/pointExposure';
import { queryPointLayer, type PointLayer, type PointLayerId } from '../src/features/world-map/server/datasets/pointLayers';

/** What the World data layers hold around a point, for the Weather panel and Ask Map (owner, 28 Nov 2026: data layers
 * usable by the live features): a circle, not its bounding box; capacity by fuel with missing capacity counted as
 * nothing; conflict in the publisher's last three years only. Power plants on the map timeline keep plants with no
 * stated year (counted apart) instead of dropping them. Made-up rows; expected values worked out by hand. */

type Row = { lat: number; lng: number; kind: string; size: number; year: number };
const layer = (id: PointLayerId, rows: Row[]): PointLayer => {
  const kinds = [...new Set(rows.map(row => row.kind))];
  return { id, datasetId: 'fixture', revision: 'fixture-1', count: rows.length, unplaced: 0, lng: new Float32Array(rows.map(row => row.lng)), lat: new Float32Array(rows.map(row => row.lat)),
    kind: new Uint8Array(rows.map(row => kinds.indexOf(row.kind))), kinds, size: new Float32Array(rows.map(row => row.size)), sizeUnit: 'fixture', year: new Int16Array(rows.map(row => row.year)),
    ids: rows.map((_, index) => `${id}-${index}`), labels: rows.map((_, index) => `${id} ${index}`), country: rows.map(() => ''), region: rows.map(() => null) as any, detail: {} };
};

const plants = layer('power-plants', [
  { lat: 30.1, lng: -97.0, kind: 'Gas', size: 3653, year: 1987 }, // about 11 km
  { lat: 30.3, lng: -97.2, kind: 'Coal', size: 1800, year: 2010 }, // about 39 km
  { lat: 31.0, lng: -97.0, kind: 'Wind', size: 250, year: 2000 }, // about 111 km: outside
  { lat: 30.0, lng: -96.9, kind: 'Solar', size: Number.NaN, year: 0 }, // about 10 km, no capacity, no year
]);
const airports = layer('airports', [
  { lat: 30.05, lng: -97.05, kind: 'large_airport', size: 4, year: 0 },
  { lat: 30.4, lng: -96.6, kind: 'heliport', size: 1, year: 0 }, // inside the bounding box, about 59 km: outside the circle
]);
const conflict = layer('conflict-events', [
  { lat: 30.0, lng: -97.0, kind: 'state-based', size: 40, year: 2019 }, // before the last three years
  { lat: 30.1, lng: -97.1, kind: 'state-based', size: 12, year: 2024 },
  { lat: 29.9, lng: -97.0, kind: 'non-state', size: Number.NaN, year: 2025 },
  { lat: 32.0, lng: -97.0, kind: 'non-state', size: 7, year: 2025 }, // outside
]);
const population = layer('population', [
  { lat: 30.0, lng: -97.0, kind: 'hex', size: 1000, year: 0 }, { lat: 30.2, lng: -97.1, kind: 'hex', size: 2500, year: 0 }, { lat: 32.0, lng: -97.0, kind: 'hex', size: 9999, year: 0 },
]);

const around = pointExposure(30, -97, 50, { population, 'power-plants': plants, airports, 'conflict-events': conflict });
assert.deepEqual(around.people, { value: 3500, hexagons: 2, approximate: true });
assert.deepEqual(around.plants, { count: 3, capacityMw: 5453, byFuel: [{ fuel: 'Gas', count: 1, capacityMw: 3653 }, { fuel: 'Coal', count: 1, capacityMw: 1800 }, { fuel: 'Solar', count: 1, capacityMw: 0 }] });
assert.deepEqual(around.airports, { count: 1, byType: [{ type: 'large_airport', count: 1 }] }, 'a point in the box corner beyond the radius is not counted');
assert.deepEqual(around.conflict, { events: 2, deaths: 12, years: { from: 2023, to: 2025 } });
assert.equal(pointExposure(30, -97, 10_000, {}).radiusKm, 250, 'the radius is bounded');
assert.deepEqual([pointExposure(30, -97, 50, {}).plants, pointExposure(30, -97, 50, { airports: null }).airports], [null, null], 'a layer not fetched is missing, not zero');

// Map timeline: commissioned by 2005, and the plant with no stated year is kept and counted apart.
const world = { west: -180, south: -90, east: 180, north: 90 };
const by2005 = queryPointLayer(plants, world, { limit: 10, yearTo: 2005, keepUndated: true });
assert.deepEqual([by2005.inBox, by2005.undated, by2005.rows.map(index => plants.kinds[plants.kind[index]])], [3, 1, ['Gas', 'Wind', 'Solar']]);
const strict = queryPointLayer(plants, world, { limit: 10, yearTo: 2005 });
assert.deepEqual([strict.inBox, strict.undated], [2, 0], 'without the option a year bound leaves undated rows out (conflict events)');
console.log('World point exposure: circle counts, capacity by fuel, last three conflict years; plants by map year keep undated rows.');
