import assert from 'node:assert/strict';
import { postLocations, postSlot, watchDashes } from '../src/features/world-map/ui/situationOverlay';
import type { GeoMediaItem } from '../src/features/world-map/ui/components/useGeoFeedMedia';

const watch = { west: 176, east: -178, north: 9, south: 2 };
const dashes = watchDashes([watch]);
assert.ok(dashes.length >= 76);
for (const [a, b, c, d] of dashes) {
  assert.ok(Math.abs(a - c) < 1);
  for (const lng of [a, c]) assert.ok(Math.abs(lng) <= 180 && (lng <= -178 || lng >= 176));
  for (const lat of [b, d]) assert.ok(lat <= 9 && lat >= 2);
  assert.ok((a === c && (a === 176 || a === -178)) || (b === d && (b === 9 || b === 2)));
}
const second = { west: -85, east: -74, north: 24, south: 19 };
assert.deepEqual(watchDashes([watch, second]), [...dashes, ...watchDashes([second])]);

const now = Date.UTC(2026, 1, 18);
const place = { label: 'Havana', lat: 23.1, lng: -82.3, basis: 'words', approximate: false, precision: 'city' } as const;
const post: GeoMediaItem = { key: 'a', kind: 'social', title: 'Havana port', place,
  at: new Date(now - 1000).toISOString(), source: 'Example', url: 'https://bsky.app/profile/example.com/post/abc' };
const located = postLocations([post, { ...post, key: 'also-at-a' }, { ...post, key: 'b', place: { ...place, lat: 20 } }], now);
assert.deepEqual(located.map(row => row.post.key), ['a', 'b']);
for (const change of [{ url: 'javascript:void(0)' }, { place: { ...place, basis: 'station' as const } },
  { place: { ...place, approximate: true } }, { place: { ...place, lat: NaN } }, { at: 'not recorded' },
  { at: new Date(now - 86400001).toISOString() }, { at: new Date(now + 60000).toISOString() }])
  assert.equal(postLocations([{ ...post, ...change }], now).length, 0);
const screen = { width: 1400, height: 850 }, inset = { left: 300, right: 350, bottom: 100 };
const point = { x: 680, y: 400 };
const news = { left: 560, right: 800, top: 315, bottom: 405 };
const right = postSlot(point, screen, inset, [news])!;
assert.ok(!right.flip && right.left > point.x && right.top > news.bottom);
const left = postSlot(point, screen, inset, [news, right])!;
assert.ok(left.flip && left.right < point.x);
assert.equal(postSlot(point, screen, inset, [news, right, left]), undefined);
assert.equal(postSlot({x: 240, y: 400}, screen, inset, []), undefined);
assert.equal(postSlot({x: 600, y: 710}, screen, inset, []), undefined);
assert.equal(postSlot({x: 1000, y: 300}, screen, inset, [])?.flip, true);
console.log('Watch bounds, social locations and panel collisions passed.');
