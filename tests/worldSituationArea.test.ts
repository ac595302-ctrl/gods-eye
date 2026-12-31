import assert from 'node:assert/strict';
import { inSituationArea, situationAreaSchema } from '../src/features/world-map/contracts/situationFilter';
import { areaCamera, areaFields, editSituationArea, reviewArea, sameArea } from '../src/features/world-map/ui/situationAreaDraft';
import { areaOutlines, DATE_LINE_FRAME, drawnArea, frameAround, frameViewBox, WORLD_FRAME } from '../src/features/world-map/ui/situationAreaMap';
import { worldSceneChangedAt, worldSceneSchema } from '../src/features/world-map/ui/worldScenes';

// Synthetic records only. All geometry is in degrees or the packaged 720 by 360 land plane.
const normal = { north: 45, south: -45, west: -90, east: 90 };
const across = { north: 45, south: -45, west: 162, east: -162 };
const planet = { north: 90, south: -90, west: -180, east: 180 };
const a = { x: .25, y: .25 }, b = { x: .75, y: .75 };
assert.equal(frameViewBox(WORLD_FRAME), '0 0 720 360');
assert.equal(frameViewBox(DATE_LINE_FRAME), '360 0 720 360');
assert.deepEqual(drawnArea(WORLD_FRAME, a, b), normal);
assert.deepEqual(drawnArea(WORLD_FRAME, b, a), normal);
assert.deepEqual(drawnArea(DATE_LINE_FRAME, { x: .45, y: .25 }, { x: .55, y: .75 }), across);
assert.deepEqual(drawnArea(DATE_LINE_FRAME, { x: .55, y: .25 }, { x: .45, y: .75 }), across);
for (const frame of [WORLD_FRAME, DATE_LINE_FRAME]) {
  assert.deepEqual(drawnArea(frame, { x: -1, y: -2 }, { x: 2, y: 1.2 }), planet);
  assert.equal(drawnArea(frame, a, { x: a.x, y: b.y }), null);
  assert.equal(drawnArea(frame, a, { x: b.x, y: a.y }), null);
  assert.equal(drawnArea(frame, a, { x: NaN, y: b.y }), null);
}
assert.equal(areaOutlines(across, WORLD_FRAME).length, 2);
assert.deepEqual(areaOutlines(across, DATE_LINE_FRAME), [{ x: 684, y: 90, width: 72, height: 180 }]);
assert.deepEqual(areaOutlines(normal, WORLD_FRAME), [{ x: 180, y: 90, width: 360, height: 180 }]);
const small = { west: 179.7, east: -179.9, north: -10.25, south: -10.5 };
for (const area of [planet, across, normal, small,
  { west: 172, east: 180, north: 90, south: 88 }, { west: -180, east: -179, north: -87, south: -90 }]) {
  assert.deepEqual(reviewArea(areaFields(area)).area, area);
  const camera = areaCamera(area);
  assert.ok(inSituationArea(camera, area));
  assert.ok(camera.range! > 0 && camera.range! <= 20_000_000);
  const frame = frameAround(area);
  assert.ok(frame.width >= 3 && frame.width <= 360);
  assert.ok(frame.north <= 90 && frame.north - frame.width / 2 >= -90);
  const topLeft = { x: ((area.west - frame.west + 360) % 360) / frame.width,
    y: (frame.north - area.north) * 2 / frame.width };
  const bottomRight = { x: topLeft.x + (area.east - area.west + (area.west > area.east ? 360 : 0)) / frame.width,
    y: (frame.north - area.south) * 2 / frame.width };
  assert.deepEqual(drawnArea(frame, topLeft, bottomRight), area);
}
assert.ok(sameArea({ ...normal, west: -180 }, { ...normal, west: 180 }));
assert.ok(!sameArea(across, { ...across, south: -46 }));
assert.deepEqual(reviewArea({ north: '+45', south: '−45,0', west: '-90.0', east: '90' }).area, normal);
for (const bad of ['', '  ', '+', '-', 'NaN', 'Infinity', '0x18', '2e1', '91', '-91', '5°']) {
  const review = reviewArea({ ...areaFields(normal), north: bad });
  assert.equal(review.area, null);
  assert.ok(review.error && review.invalid?.includes('north'));
}
for (const changes of [{ west: '180', east: '-180' }, { west: '181' }, { east: '-181' },
  { west: '90' }, { north: '-45' }, { south: '46' }]) {
  const review = reviewArea({ ...areaFields(normal), ...changes });
  assert.equal(review.area, null);
  assert.ok(review.error);
}

const createdAt = '2026-12-25T00:00:00Z', checkedAt = '2026-12-27T12:00:00Z';
const prior = worldSceneSchema.parse({
  version: 2, id: crypto.randomUUID(), name: 'Harbour', savedAt: createdAt,
  camera: { lat: 1, lng: 2, range: 1234 }, layers: {}, cameras: [],
  watch: { area: normal, question: 'Is the port open?', answer: 'yes', checkedAt, words: ['port'], createdAt, verified: [] },
});
const now = new Date('2026-12-26T00:00:00Z'); // Earlier than a prior check, as on a second device.
const edited = editSituationArea(prior, 'Port', [], prior.watch!.question!, across, undefined, now);
assert.equal(edited.id, prior.id);
assert.equal(edited.savedAt, prior.savedAt);
assert.ok(worldSceneChangedAt(edited) > worldSceneChangedAt(prior));
assert.equal(edited.watch?.answer, undefined);
assert.equal(edited.watch?.checkedAt, undefined);
assert.deepEqual(edited.watch?.area, across);
assert.equal(edited.camera?.lng, 180);
const position = { lat: 2, lng: 179, range: 245000 };
assert.deepEqual(editSituationArea(prior, 'Port', [], '', across, position).camera, position);
const marked = worldSceneSchema.parse({ ...prior, watch: { ...prior.watch, verified: [
  { id: 'first', title: 'Port closed', note: 'Earlier note', at: checkedAt },
] } });
const unchanged = JSON.stringify(marked);
const rename = editSituationArea(marked, 'New name', ['cargo'], prior.watch!.question!, { ...normal }, position);
assert.equal(rename.id, marked.id);
assert.equal(rename.watch?.answer, 'yes');
assert.deepEqual(rename.camera, marked.camera);
assert.deepEqual(rename.watch?.verified, marked.watch?.verified);
const moved = editSituationArea(marked, 'New port', ['cargo'], 'Has cargo moved?', small);
assert.notEqual(moved.id, marked.id);
assert.deepEqual(moved.watch?.area, small);
assert.deepEqual(moved.watch?.verified, []);
assert.equal(moved.watch?.answer, undefined);
assert.equal(moved.watch?.checkedAt, undefined);
assert.equal(moved.watch?.startedFrom?.id, marked.id);
assert.ok(inSituationArea(moved.camera!, small));
assert.doesNotMatch(JSON.stringify(moved), /Earlier note|Port closed/);
assert.equal(JSON.stringify(marked), unchanged);
assert.throws(() => editSituationArea(marked, 'Bad', [], '', { ...normal, north: 91 }));
assert.equal(situationAreaSchema.safeParse(moved.watch?.area).success, true);
console.log('Watched areas support local drawing, date-line crossings, keyboard bounds and evidence-safe edits.');
