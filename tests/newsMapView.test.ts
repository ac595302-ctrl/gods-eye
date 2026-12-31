import assert from 'node:assert/strict';
import { MAP_HEIGHT, MAP_WIDTH, MOST_ZOOM, WHOLE, atPlace, storyVolume, insideWorld, mapLand, marksOf, namesOf, viewOf, zoomAt } from '../src/features/world-map/widgets/newsMapView';

/** The overview's news map (owner, 23 Dec 2026): places that lie on each other become one mark, zooming takes them apart,
 * the view never leaves the world, and no name lies on a mark or on another name. */
const place = (label: string, lat: number, lng: number, count = 1) => ({ key: label, label, lat, lng, count });
const europe = [place('London, England', 51.51, -0.13, 4), place('Brussels, Belgium', 50.85, 4.35), place('Paris, France', 48.86, 2.35, 2), place('Beirut, Lebanon', 33.89, 35.5, 2), place('Haifa, Israel', 32.79, 34.99)];
const world = [...europe, place('West Vancouver, Canada', 49.33, -123.16), place('Philadelphia, United States', 39.95, -75.17), place('Manila, Philippines', 14.6, 120.98)];
const px = 385 / MAP_WIDTH;

assert.deepEqual([1,2,4,5,30].map(storyVolume), ['single','medium','medium','high','high']);
const whole = marksOf(world, WHOLE, px);
assert.equal(whole.reduce((sum, mark) => sum + mark.count, 0), 13, 'no story is lost when marks join');
assert.ok(whole.length < world.length, 'places that lie on each other are one mark');
for (const a of whole) for (const b of whole) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= a.r + b.r, 'no mark lies on another mark');
const joined = whole.find(mark => mark.items.some(item => item.key.startsWith('London')))!;
assert.ok(joined.items.length > 1);
const near = viewOf(joined.items.map(atPlace), MOST_ZOOM), apart = marksOf(world, near, px).filter(mark => mark.items.some(item => joined.items.includes(item as never)));
assert.equal(apart.length, joined.items.length, 'a press on a joined mark takes its places apart');
for (const mark of apart) assert.ok(Math.abs(mark.x) <= 385 / 2 && Math.abs(mark.y) <= 385 * MAP_HEIGHT / MAP_WIDTH / 2, 'and all of them are in view');

// Zooming keeps what is under the pointer, and stays inside the world.
const at = atPlace(europe[0]), zoomed = zoomAt(WHOLE, at, 5);
assert.ok(Math.abs((at.x - zoomed.x) * zoomed.k - (at.x - WHOLE.x)) < 1e-6);
assert.deepEqual(zoomAt(zoomed, at, 0.001), WHOLE, 'zooming out ends at the whole world');
const corner = insideWorld({ x: -500, y: 9_000, k: 4 });
assert.equal(corner.x, MAP_WIDTH / 8); assert.equal(corner.y, MAP_HEIGHT - MAP_HEIGHT / 8);
assert.equal(insideWorld({ x: 0, y: 0, k: 900 }).k, MOST_ZOOM);

const height = 385 * MAP_HEIGHT / MAP_WIDTH, names = namesOf(whole, 385, height);
assert.ok(names.some(name => name.text === 'Manila')); assert.ok(names.every(name => !name.text.includes(',')));
for (const name of names) for (const mark of whole) { const left = name.end ? name.x - name.text.length * 6.3 : name.x, right = name.end ? name.x : name.x + name.text.length * 6.3; assert.ok(right <= mark.x - mark.r || left >= mark.x + mark.r || Math.abs(name.y - mark.y) >= mark.r + 8, `${name.text} lies on a mark`); }

const land = mapLand();
assert.ok(land.startsWith('M') && !/NaN|Infinity/.test(land)); assert.equal(mapLand(), land, 'the land is made once');
console.log('News map: joined marks, zoom, limits, names and land pass. No provider/model calls.');
