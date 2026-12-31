import assert from 'node:assert/strict';
import { FRAME_AGE_MS, FRAMES_PER_CAMERA, TOTAL_BYTES, frameNear, framesToDrop } from '../src/features/world-map/runtime/cameraFrames';
import { cameraCardFromSelection, cameraChoices, cameraImagePath, normalizePinnedCamera, readPinnedCameras, safePersistentCameraImage, searchCameras, selectionFromCamera } from '../src/features/world-map/ui/cameraCard';
import { outagesAt } from '../src/features/world-map/runtime/mapTimeline';

/** The camera card (owner, 30 Nov 2026): recorded pictures stay within bounds; every camera can be reached from one card. */
const now = Date.UTC(2026, 10, 30, 9);
// Bounds: too old, too many of one camera, too much in all; the newest always stay.
const many = Array.from({ length: FRAMES_PER_CAMERA + 5 }, (_, index) => ({ camera: 'a', at: now - index * 1000, bytes: 10 }));
const dropped = framesToDrop([...many, { camera: 'b', at: now - FRAME_AGE_MS - 1, bytes: 10 }], now);
assert.equal(dropped.length, 6);
assert.ok(dropped.some(([camera]) => camera === 'b'), 'a picture older than a day goes');
assert.ok(dropped.filter(([camera]) => camera === 'a').every(([, at]) => at <= now - FRAMES_PER_CAMERA * 1000), 'the oldest of one camera go first');
const heavy = Array.from({ length: 5 }, (_, index) => ({ camera: 'c' + index, at: now - index * 1000, bytes: TOTAL_BYTES / 4 }));
assert.deepEqual(framesToDrop(heavy, now), [['c4', now - 4000]], 'over the total, the oldest picture goes');
assert.deepEqual(framesToDrop(heavy.slice(0, 4), now), []);

// A past time picks the nearest picture, and none when there is none close to it.
const frames = [{ at: now - 3_600_000 }, { at: now - 600_000 }, { at: now }];
assert.equal(frameNear(frames, now - 500_000), 1);
assert.equal(frameNear(frames, now - 2.2 * 3_600_000), -1);
assert.equal(frameNear([], now), -1);

// One identity for the card, its pin, and the map's selection; a provider's earlier pictures come with it.
const caltrans = { name: 'I-580 West of SR-24', lat: 37.82, lng: -122.27, publicTrafficCamera: { id: 'ca-4-1', name: 'I-580', providerLabel: 'Caltrans District 4', imageUrl: 'https://cwwp2.dot.ca.gov/a.jpg', history: [{ url: 'https://cwwp2.dot.ca.gov/a-1.jpg', minutesAgo: 60 }, { url: 5, minutesAgo: 'x' }] } };
const camera = cameraCardFromSelection(caltrans)!;
assert.equal(camera.id, 'ca-4-1');
assert.deepEqual(camera.history, [{ url: 'https://cwwp2.dot.ca.gov/a-1.jpg', minutesAgo: 60 }], 'a malformed earlier picture is left out');
assert.deepEqual(cameraCardFromSelection(selectionFromCamera(camera)), {
  ...camera, image: cameraImagePath(camera.image!), history: [{ url: cameraImagePath(camera.history![0].url), minutesAgo: 60 }],
  sourceUrl: undefined, observedAt: undefined,
});
const texas = cameraCardFromSelection({ name: 'IH35 @ 6th', lat: 30.2, lng: -97.7, txdotCamera: { icd_Id: 7, districtCode: 'AUS', name: 'IH35' } })!;
assert.equal(texas.id, 'txdot:7');
assert.equal(cameraCardFromSelection(selectionFromCamera(texas))!.id, 'txdot:7');
assert.deepEqual(cameraCardFromSelection(selectionFromCamera(texas))!.txdot, { icdId: '7', districtCode: 'AUS' });
assert.equal(cameraCardFromSelection(selectionFromCamera(texas))!.providerId, 'txdot');
const singapore = cameraCardFromSelection({ name: 'Camera 2702', lat: 1.45, lng: 103.77, publicTrafficCamera: {
  id: 'singapore-lta-2702', provider: 'singapore-lta', providerLabel: 'LTA', status: 'published',
  imageUrl: '/api/public-traffic-camera-media?provider=singapore-lta&cameraId=2702',
  pageUrl: 'https://data.gov.sg/datasets/example', licenseUrl: 'https://developers.data.gov.sg/open-data-licence',
  lastUpdated: '2026-12-30T20:00:01Z', rawImageUrl: 'https://images.data.gov.sg/api/traffic-images/2026/12/8ab-1.jpg',
} })!;
assert.deepEqual(cameraCardFromSelection(selectionFromCamera(singapore)), singapore);
const singaporeSelection = selectionFromCamera(singapore);
assert.ok('publicTrafficCamera' in singaporeSelection && singaporeSelection.publicTrafficCamera);
assert.equal(Object.hasOwn(singaporeSelection.publicTrafficCamera, 'rawImageUrl'), false);
const texasLegacy = normalizePinnedCamera({ id: 'txdot:old', name: 'Old Texas camera', lat: 30, lng: -97,
  provider: 'TxDOT', image: '/api/txdot/DistrictIts/GetCctvSnapshotByIcdId?icdId=IH37%20%40%20Road&districtCode=AUS' })!;
assert.deepEqual(texasLegacy.txdot, { icdId: 'IH37 @ Road', districtCode: 'AUS' }, 'legacy locally saved snapshot path rehydrates its provider descriptor');
assert.equal(texasLegacy.image, undefined);
assert.equal(normalizePinnedCamera({ ...singapore, providerId: undefined })?.providerId, 'singapore-lta');
for (const unsafe of [
  'https://arbitrary.example.test/photo.jpg',
  cameraImagePath('https://arbitrary.example.test/photo.jpg'),
  cameraImagePath('https://cwwp2.dot.ca.gov/image.jpg?token=private'),
  '/api/public-traffic-camera-media?provider=singapore-lta&cameraId=2702&token=private',
  '/api/txdot/Admin?camera=1',
]) assert.equal(safePersistentCameraImage(unsafe), undefined, 'unsafe or unrecognized camera image is excluded');

assert.equal(cameraCardFromSelection({ name: 'A story', lat: 1, lng: 1 }), null);
assert.match(cameraImagePath('https://example.test/a b.jpg'), /^\/api\/public-traffic-camera-media\?url=https%3A%2F%2F/);

// The arrows and the search reach every loaded layer, nearest first, each camera once.
const row = (id: string, name: string, lat: number, lng: number) => ({ name, lat, lng, info: { name, lat, lng, publicTrafficCamera: { id, name, providerLabel: 'P', imageUrl: 'https://x.test/i.jpg' } } });
const choices = cameraChoices([
  { layerId: 'seattle', provider: 'Seattle', rows: [row('s1', 'Broad St & 5th', 47.6, -122.3), row('s2', 'Ranch Road 12', 47.7, -122.3)] },
  { layerId: 'london', provider: 'London', rows: [row('l1', 'Edgware Road', 51.5, -0.17), row('s1', 'Broad St & 5th', 47.6, -122.3)] },
], { lat: 47.61, lng: -122.31 });
assert.deepEqual(choices.map(choice => choice.id), ['s1', 's2', 'l1']);
assert.deepEqual(searchCameras(choices, 'road', null).found.map(choice => choice.id), ['s2', 'l1', 's1'], 'a word that starts with "road" comes before "Broad"');
assert.deepEqual(searchCameras(choices, 'road', 'london').found.map(choice => choice.id), ['l1']);
assert.deepEqual(searchCameras(choices, 'road london', null).found.map(choice => choice.id), ['l1']);
assert.deepEqual(searchCameras(choices, '', null, 2), { found: choices.slice(0, 2), total: 3 });

// Pins survive; anything unreadable is left out rather than breaking the map.
const store = (value: string | null) => ({ getItem: () => value });
assert.deepEqual(readPinnedCameras(store(null)), []);
assert.deepEqual(readPinnedCameras(store('not json')), []);
assert.equal(readPinnedCameras(store(JSON.stringify([camera, { id: 'x' }, null, ...Array.from({ length: 20 }, (_, index) => ({ ...camera, id: 'p' + index }))]))).length, 12);

// Internet outages at a past time: events that had begun and not yet ended; live returns the rows themselves.
const outages = [{ id: 'o1', country: 'Testland', title: '2', count: 2, ongoing: 1, events: [{ start: '2026-11-29T10:00:00Z', end: '2026-11-29T12:00:00Z' }, { start: '2026-11-30T01:00:00Z', end: null }] }];
assert.equal(outagesAt(outages, null), outages);
assert.equal(outagesAt(outages, new Date('2026-11-29T11:00:00Z'))[0].count, 1);
assert.deepEqual(outagesAt(outages, new Date('2026-11-29T13:00:00Z')), []);
assert.equal(outagesAt(outages, new Date('2026-11-30T05:00:00Z'))[0].title, '1 internet outage in Testland then');
console.log('worldMapCameraCard: ok');
