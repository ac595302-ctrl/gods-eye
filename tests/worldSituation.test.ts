import assert from 'node:assert/strict';
import {
  answerSituation, areaAroundCamera, clearVerified, inSituationArea, isSituationStory, isSituationVerified, isVerifiableSituationStory,
  matchesSituationStory, matchesSituationWords, publicSituationUrl, situationAreaLabel, situationStatus,
  situationSummary, situationWatchSchema, situationWords, toggleVerified, type SituationWatch,
} from '../src/features/world-map/ui/situation';
import { situationStart, situationStartSchema } from '../src/features/world-map/contracts/situationStart';
import { captureWorldScene, editWatchedScene, validWorldScene, withSituationWatch } from '../src/features/world-map/ui/worldScenes';
import { snapRect } from '../src/features/world-map/ui/mapCapture';
import { situationReport, situationStories } from '../src/features/world-map/ui/situationReport';
import type { NewsGeoPoint } from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';

// World Map situations (27 Dec 2026). SYNTHETIC views, stories and times only; no network, no model.
const now = new Date('2026-12-27T10:00:00Z');
assert.deepEqual(situationWords(' Havana, blockade,\nhavana , warship,, '), ['Havana', 'blockade', 'warship'], 'split on commas and lines, repeats removed without regard to case');

// The camera's area: a box around the point; a box over the date line has west > east and still holds its points.
const cuba = areaAroundCamera({ lat: 21.5, lng: -79.5, range: 1_500_000 })!;
assert.ok(cuba.south < 21.5 && cuba.north > 21.5 && cuba.west < -79.5 && cuba.east > -79.5);
assert.ok(inSituationArea({ lat: 23.1, lng: -82.4 }, cuba), 'Havana is inside');
assert.ok(!inSituationArea({ lat: 40.7, lng: -74 }, cuba), 'New York is outside');
const fiji = areaAroundCamera({ lat: -17, lng: 179.5, range: 400_000 })!;
assert.ok(fiji.west > fiji.east, 'crosses the date line');
assert.ok(inSituationArea({ lat: -17, lng: -179.8 }, fiji) && inSituationArea({ lat: -17, lng: 179.2 }, fiji));
assert.equal(areaAroundCamera(null), null);
assert.equal(areaAroundCamera({ lat: 91, lng: 0 }), null);
assert.equal(areaAroundCamera({ lat: 12, lng: 9, range: NaN }), null);
assert.equal(inSituationArea({ lat: -17, lng: 181 }, fiji), false, 'a date-line box still rejects an invalid longitude');
assert.equal(inSituationArea({ lat: 0, lng: -180 }, { west: 170, east: 180, north: 1, south: -1 }), true);
const pole = areaAroundCamera({ lat: 90, lng: 1, range: 100 })!;
assert.ok(inSituationArea({ lat: 90, lng: -150 }, pole));
assert.equal(situationAreaLabel({ west: 170, east: -170, north: -10, south: -20 }), '20.000° S to 10.000° S, 170.000° E to 170.000° W across the date line');

// Words are whole words; no words means everything in the area.
assert.ok(matchesSituationWords('Warship seen off Havana harbour', ['havana']));
assert.ok(!matchesSituationWords('Havanaise music festival', ['havana']), 'part of a word is not a match');
assert.ok(matchesSituationWords('anything', []));
assert.ok(matchesSituationWords('San Jose\u0301 harbour', ['San José']), 'composed and decomposed names agree');
assert.throws(() => situationWords('a'.repeat(41)), /40/);
assert.throws(() => situationWords(Array.from({ length: 13 }, (_, i) => 'word' + i).join(',')), /12/);
assert.throws(() => situationWords('!?!'), /letter or number/);

// The operator's answer and verified marks; the app never sets them by itself.
const watch: SituationWatch = situationWatchSchema.parse({ question: 'Has a landing been reported?', words: ['Havana'], area: cuba, verified: [], createdAt: now.toISOString() });
assert.equal(watch.answer, undefined);
const answered = answerSituation(watch, 'no', now);
assert.equal(answered.answer, 'no'); assert.equal(answered.checkedAt, now.toISOString());
assert.equal(answerSituation(answered, undefined, now).checkedAt, undefined, 'clearing the answer clears the time');
const marked = toggleVerified(answered, { id: 'story-1', title: 'Coast guard confirms patrol', url: 'https://example.org/a' }, now);
assert.equal(situationStatus({ id: 'story-1' }, marked), 'verified');
assert.equal(situationStatus({ id: 'story-2' }, marked), 'reported', 'a publication is reported, never verified by its rating');
assert.equal(situationStatus({ id: 'ship-1', kind: 'sensor' }, marked), 'tracked');
assert.equal(toggleVerified(marked, { id: 'story-1', title: 'Coast guard confirms patrol', url: 'https://example.org/a' }, now).verified.length, 0, 'the same button clears the mark');
assert.throws(() => toggleVerified(marked, { id: 'story-1', title: 'x' }, now), /story changed/);
let many = answered;
for (let index = 0; index < 24; index++) many = toggleVerified(many, { id: `s${index}`, title: `Story ${index}`, url: 'https://example.org/' + index }, now);
assert.equal(many.verified.length, 24); assert.equal(many.verified[0].id, 's23', 'newest first, bounded');
assert.throws(() => toggleVerified(many, { id: 'overflow', title: 'New', url: 'https://example.org/new' }), /Clear a mark/);
assert.equal(many.verified.at(-1)?.id, 's0', 'the helper cannot silently displace an operator decision');
assert.equal(isVerifiableSituationStory({ id: 'new', title: 'Unlinked' }), false);
assert.throws(() => toggleVerified(watch, { id: 'new', title: 'Unlinked' }), /public link or an exact/);
assert.equal(isVerifiableSituationStory({ id: 'known', title: 'Exact', canonicalArticleId: 'article', canonicalRevisionId: 'rev' }), true);
assert.equal(situationWatchSchema.safeParse({ ...watch, verified: [{ id: 'legacy', title: 'Historic', at: now.toISOString() }] }).success, true);
assert.match(situationSummary('Cuba', marked), /Situation "Cuba" watches .* for Havana\. Question: "Has a landing been reported\?", answered No by the operator/);
assert.equal(situationStatus({ id: 'story-1', kind: 'sensor' }, marked), 'tracked', 'a colliding sensor ID is never operator verified');
assert.equal(situationWatchSchema.safeParse({ ...watch, answer: 'no' }).success, false, 'a checked answer needs its timestamp');
assert.equal(situationWatchSchema.safeParse({ ...watch, verified: [...marked.verified, ...marked.verified] }).success, false);
assert.throws(() => toggleVerified(watch, { id: 'x'.repeat(257), title: 'One' }), /source ID/);
assert.throws(() => toggleVerified(watch, { id: 'private', title: 'Private', privateSourceType: 'email' }), /public story/);
for (const badUrl of ['javascript:alert(1)', 'https://localhost/private', 'https://news.example/item?access_token=fixture',
  'https://news.example/item?redirect=%2Fread%3Faccess_token%3Dsynthetic',
  'https://news.example/item?redirect=' + encodeURIComponent(encodeURIComponent('/read?code=synthetic')),
  'https://news.example/item?redirect=' + encodeURIComponent('//localhost/hidden'),
  'https://news.example/item#path?code=synthetic',
  'https://news.example/item?%2563ode=synthetic',
  'https://news.example/item?redirect=' + encodeURIComponent('https://other.example/media#api_key=fixture')]) {
  assert.equal(publicSituationUrl(badUrl), undefined);
  assert.throws(() => toggleVerified(watch, { id: 'url', title: 'One', url: badUrl }), /safe public link/);
  assert.equal(situationWatchSchema.safeParse({ ...watch, verified: [{ ...marked.verified[0], url: badUrl }] }).success, false);
}
assert.ok(publicSituationUrl('https://news.example/story?section=world&ref=Havana%20news'));
assert.ok(publicSituationUrl('https://news.example/item?redirect=%2Fread%3Fsection%3Dworld'));

// A situation is a version 2 saved view; version 1 views still read, and a watch on a version 1 view is refused.
const view = { camera: { lat: 21.5, lng: -79.5, range: 1_500_000 }, layers: {}, cameras: [] };
const plain = captureWorldScene('Caribbean', view), watched = captureWorldScene('Cuba', view, marked);
assert.equal(plain.version, 1); assert.equal(watched.version, 2); assert.ok(validWorldScene(JSON.parse(JSON.stringify(watched))));
assert.equal(validWorldScene({ ...watched, version: 1 }), null);
const unwatched = withSituationWatch(watched, undefined);
assert.equal(unwatched.version, 1); assert.equal(unwatched.id, watched.id, 'one record, one ID');

// Snap frames: centred, in the post's shape, never larger than the map.
assert.deepEqual(snapRect({ left: 0, top: 0, width: 1600, height: 900 }, 'map'), { left: 0, top: 0, width: 1600, height: 900 });
assert.deepEqual(snapRect({ left: 0, top: 0, width: 2000, height: 900 }, '16:9'), { left: 200, top: 0, width: 1600, height: 900 });
assert.deepEqual(snapRect({ left: 10, top: 20, width: 1000, height: 900 }, '1:1'), { left: 60, top: 20, width: 900, height: 900 });
assert.deepEqual(snapRect({ left: 0, top: 0, width: 1000, height: 1000 }, '4:5'), { left: 100, top: 0, width: 800, height: 1000 });

// The report: only stories in the area that name the words, each a citation; the answer is the operator's.
const point = (id: string, title: string, lat: number, lng: number, timestamp: number, locationName = 'Havana') => ({ id, title, summary: '', source: 'Example Wire', url: `https://example.org/${id}`, lat, lng, locationName, timestamp }) as unknown as NewsGeoPoint;
const points = [point('a', 'Warships gather near Havana', 23.1, -82.4, 2), point('b', 'Havana port reopens', 23.1, -82.3, 3), point('c', 'Havana Street fair in Miami', 25.8, -80.2, 4), point('d', 'Market report', 23, -81.6, 5, 'Matanzas')];
assert.deepEqual(situationStories(points, marked).map(item => item.id), ['c', 'b', 'a']);
const story = { ...points[0], canonicalArticleId: 'article-A', canonicalRevisionId: 'revision-1' };
const checked = toggleVerified(watch, story, now);
const precise = toggleVerified(watch, { ...story, recordDate: '2026-11', geoPrecision: 'region', geoConfidence: 0.2 }, now).verified[0];
assert.deepEqual([precise.source, precise.publishedAt, precise.locationName, precise.geoPrecision, precise.approximate, precise.pinned],
  ['Example Wire', '2026-11', 'Havana', 'region', true, false]);
assert.equal(toggleVerified(watch, { ...story, recordDate: null }, now).verified[0].publishedAt, undefined, 'unknown publication date kept unknown');
assert.equal(isSituationVerified({ ...story, id: 'another-layer' }, checked), true, 'the same article edition appears on another layer');
assert.equal(isSituationVerified({ ...story, canonicalRevisionId: 'revision-2' }, checked), false);
assert.equal(isSituationVerified({ ...story, canonicalArticleId: 'article-B' }, checked), false);
assert.throws(() => toggleVerified(checked, { ...story, canonicalRevisionId: 'revision-2' }), /story changed/);
const articleB = { ...points[1], canonicalArticleId: 'article-B', canonicalRevisionId: 'revision-2' };
const both = toggleVerified(checked, articleB, now);
assert.deepEqual(toggleVerified(both, { ...story, id: articleB.id }, now).verified.map(entry => entry.canonicalArticleId),
  ['article-B'], 'clearing a relocated article edition cannot clear a different mark that reused its point ID');
assert.deepEqual(clearVerified(checked, story.id).verified, []);
assert.equal(isSituationVerified({ ...points[0], title: 'Correction' }, toggleVerified(watch, points[0], now)), false);
assert.equal(isSituationStory({ ...story, pinned: true, url: undefined, geoMethod: 'manual-pin' }), false);
assert.equal(isSituationStory({ ...story, pinned: true }), true, 'a public article can have a user-selected pin');
assert.equal(matchesSituationStory({ ...story, privateSourceType: 'email' }, watch), false);
assert.equal(matchesSituationStory({ ...story, title: 'Port', summary: 'closed' }, { ...watch, words: ['Port closed'] }), false, 'do not join evidence fields to create a phrase');
assert.equal(matchesSituationStory({ ...story, title: 'Port closed', locationName: 'Havana' }, watch), true, 'a location name is a searchable field');
const report = situationReport(watched as typeof watched & { watch: SituationWatch }, points, { originalId: 'orig_abcdef12', width: 1600, height: 900 }, now);
assert.match(report.markdown, /\*\*Has a landing been reported\?\*\* No, as checked by the operator/);
assert.match(report.markdown, /!\[Map of Cuba\]\(\/api\/workspace\/originals\/orig_abcdef12\/content\)/);
assert.match(report.markdown, /\*\*Verified\.\*\* Coast guard confirms patrol/);
assert.ok(!report.markdown.includes('Market report'), 'a story without the words is left out');
assert.deepEqual(report.citations.map(citation => citation.remoteId).sort(), ['a', 'b', 'c', 'story-1'], 'every reported story and the earlier verification keep separate source IDs');
console.log('worldSituation: ok');

// Only a draft may come from another feature. Never inherit decisions or locations supplied as text.
const pointForDraft = { label: 'Havana', lat: 23.1, lng: -82.35 };
const draftFromNews = situationStart('story', pointForDraft, {
  title: 'New port rules for Havana Airport', tags: ['#Airport', 'air', 'airport', 'country:CU', 'never in the headline'],
});
assert.deepEqual(draftFromNews?.words, ['Airport']);
assert.equal(situationStart('story', pointForDraft, { title: 'Private', privateSourceType: 'email' }), null);
assert.equal(situationStart('search', { ...pointForDraft, lat: 270 }), null);
assert.equal(situationStartSchema.safeParse({ ...draftFromNews, verified: [], answer: 'yes' }).success, false);
assert.deepEqual(situationStart('place', pointForDraft)?.words, ['Havana']);
const rename = editWatchedScene(watched, 'Havana terminal', ['shipping'], marked.question!, now);
assert.equal(rename.id, watched.id);
assert.equal(rename.savedAt, watched.savedAt);
assert.equal(rename.watch?.checkedAt, marked.checkedAt);
assert.equal(rename.watch?.answer, marked.answer);
assert.deepEqual(rename.watch?.verified, marked.verified);
const reword = editWatchedScene(rename, rename.name, [], 'Has cargo moved?', now);
assert.ok(reword.watch!.revisedAt! > rename.watch!.revisedAt!);
assert.equal(reword.watch?.checkedAt, undefined);
assert.equal(reword.watch?.answer, undefined);
assert.deepEqual(reword.watch?.area, marked.area);
assert.deepEqual(reword.watch?.verified, marked.verified);
