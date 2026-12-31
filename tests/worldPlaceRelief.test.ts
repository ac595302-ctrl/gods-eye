import assert from 'node:assert/strict';
import { reliefBox, reliefRadiusKm, shadeRelief } from '../src/features/world-map/ui/placeRelief';
import { childrenCentre } from '../src/features/world-map/server/worldPlaceRoutes';

/** A place card with no photo shows the place's own ground (owner, 28 Nov 2026: "make sure every location has an
 * image"): a box sized by the place, the place a little above the middle, never across 180°; shaded relief lit from the
 * north-west with water flat and missing cells neutral; a place with no position of its own uses the middle of the
 * places under it. Made-up grids and places; expected values worked out by hand. */

const city = { lat: 30, lng: -95, level: 'locality', subtype: 'locality', areaKm2: null, population: 2_300_000 };
assert.equal(reliefRadiusKm(city), 28);
assert.equal(reliefRadiusKm({ ...city, population: 4_000 }), 7);
assert.equal(reliefRadiusKm({ ...city, level: 'district', population: null }), 22);
assert.equal(Math.round(reliefRadiusKm({ ...city, level: 'region', areaKm2: 7_000 }) * 10) / 10, 59, 'area: the radius of a circle that size, with a margin');
assert.equal(reliefRadiusKm({ ...city, level: 'country', areaKm2: 17_100_000 }), 2200, 'bounded');
assert.equal(reliefRadiusKm({ ...city, spreadKm: 30 }), 37.5);
assert.equal(reliefRadiusKm({ ...city, spreadKm: 0 }), 6, 'one place under it: still some ground around it');

const box = reliefBox(city);
const tall = 56 / 111.32, across = tall * 2.6 / Math.cos(30 * Math.PI / 180);
assert.ok(Math.abs(box.north - box.south - tall) < 1e-9 && Math.abs(box.east - box.west - across) < 1e-9);
assert.ok(Math.abs((box.north - city.lat) / tall - .42) < 1e-9, 'the place sits a little above the middle, clear of the title');
const edge = reliefBox({ ...city, lng: 179.5 });
assert.equal(edge.east, 180, 'never across 180 degrees: shifted inside');
assert.ok(edge.west < 179.5 && Math.abs(edge.east - edge.west - across) < 1e-9);

// A 20 x 10 grid at the equator, 0.2 x 0.1 degrees: sea in the west half, a ridge peaking at column 15, one missing cell.
const columns = 20, rows = 10, metres = new Int16Array(columns * rows);
for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) metres[row * columns + column] = column < 10 ? -50 : 1000 - Math.abs(column - 15) * 100;
metres[5 * columns + 18] = -32768;
const shaded = shadeRelief({ west: 0, south: 0, east: .2, north: .1, columns, rows, metres });
const pixel = (column: number, row: number) => [...shaded.pixels.slice((row * columns + column) * 4, (row * columns + column) * 4 + 3)];
const brightness = (column: number, row: number) => pixel(column, row).reduce((a, b) => a + b, 0);
assert.equal(shaded.water, 100);
assert.equal(shaded.land, 99);
assert.ok(brightness(13, 3) > brightness(17, 3), 'the slope facing west (toward the light) is brighter than the one facing east');
assert.deepEqual(pixel(18, 5), [13, 24, 38], 'a missing cell is neutral, never drawn as sea or land');
assert.deepEqual(pixel(2, 2), pixel(7, 8), 'the sea is flat');
// Slopes are 100 m per 1,113 m cell (about 0.09): raised about 9x so the steepest tenth reads as about 40 degrees.
assert.ok(shaded.raised > 8 && shaded.raised < 10, `raised ${shaded.raised}`);
assert.equal(shadeRelief({ west: 0, south: 0, east: .2, north: .1, columns, rows, metres: new Int16Array(columns * rows).fill(10) }).raised, 1, 'flat ground is not raised');

// No position of its own: the middle of the places under it (longitudes on the circle), and how far they spread.
const store = { getWorldMemoryObject: (id: string) => ({ a: { metadata: { lat: 0, lng: 179 } }, b: { metadata: { lat: 0, lng: -179 } }, c: { metadata: {} } } as any)[id] || null };
const centre = childrenCentre(store, ['a', 'b', 'c', 'missing'])!;
assert.equal(Math.abs(centre.lng), 180, 'across the antimeridian the middle is at 180, not 0');
assert.deepEqual([centre.lat, centre.places, Math.round(centre.spreadKm)], [0, 2, 111]);
assert.equal(childrenCentre(store, ['c', 'missing']), null, 'no place under it with a position: no ground');
console.log('Place relief: box by place, mark above the middle, inside 180 degrees; north-west light, flat sea, neutral gaps; ground from places under it.');
