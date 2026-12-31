import assert from 'node:assert/strict';
import { coverageModel, joinPlaces, leadingRelations, placesCentre, recordsBetween, recordsByLayer, relationGroups, timelineModel } from '../src/features/world-map/runtime/askMapViewModel';
import { answerExcerpt } from '../src/features/world-map/ui/askMapAnswer';

/** Ask Map's Coverage, Timeline and Relations tabs: every number comes from the capture or from recorded links. */
const captured = Date.UTC(2026, 10, 29, 12, 30), iso = (hoursAgo: number) => new Date(captured - hoursAgo * 3_600_000).toISOString();
const snapshot = { camera: null, notices: ['Reduced to the nearest 12,000 records.'],
  layers: [{ id: 'newsWorld', name: 'World', enabled: true, loaded: 3 }, { id: 'newsEurope', name: 'Europe', enabled: true, loaded: 2 }, { id: 'earthquakes', name: 'Earthquakes', enabled: true, loaded: 1 },
    { id: 'cctv', name: 'London · TfL', enabled: true, loaded: 2 }, { id: 'firms', name: 'Fires', enabled: true, loaded: 0 }, { id: 'aviation', name: 'Aviation', enabled: false, loaded: 0, note: 'Off' }],
  points: [
    { id: 'n1', title: 'One', lat: 1, lng: 1, layerId: 'newsWorld', source: 'Reuters', date: iso(1) }, { id: 'n2', title: 'Two', lat: 2, lng: 2, layerId: 'newsWorld', source: 'AP', date: iso(30) },
    { id: 'n3', title: 'Three', lat: 3, lng: 3, layerId: 'newsWorld', source: 'AP' }, { id: 'q1', title: 'Quake', lat: 4, lng: 4, layerId: 'earthquakes', source: 'USGS', date: iso(2) },
    { id: 'c1', title: 'Cam', lat: 51, lng: 0, layerId: 'cctv' }, { id: 'c2', title: 'Cam', lat: 51, lng: 0, layerId: 'cctv' }] };
const layersOf = new Map([['n1', ['newsWorld', 'newsEurope']], ['n2', ['newsWorld', 'newsEurope']], ['n3', ['newsWorld']]]);

const coverage = coverageModel(snapshot, captured, layersOf);
assert.deepEqual(coverage.groups.map(group => [group.kind, group.records, group.rows.map(row => row.id)]), [['stories', 3, ['newsWorld', 'newsEurope']], ['events', 1, ['earthquakes']], ['places', 2, ['cctv']]]);
const europe = coverage.groups[0].rows[1];
assert.deepEqual([europe.lastDay, europe.sources, europe.newest], [1, 2, Date.parse(iso(1))], 'a regional layer counts the stories that are in it, not only those first captured under it');
assert.deepEqual(coverageModel(snapshot, captured).groups[0].rows[1].newest, null, 'without memberships a story counts in one layer');
assert.deepEqual(coverage.quiet.map(row => row.id), ['firms'], 'on with nothing loaded is not called empty coverage'); assert.deepEqual(coverage.off.map(row => row.id), ['aviation']);
assert.deepEqual(coverage.notices, ['Reduced to the nearest 12,000 records.']);
assert.deepEqual(recordsByLayer(snapshot, layersOf).get('newsEurope')!.map(point => point.id), ['n1', 'n2']);

const day = timelineModel(snapshot, captured, 24);
assert.equal(day.buckets.length, 24); assert.equal(day.total, 2); assert.equal(day.older, 1); assert.equal(day.undated, 3);
assert.equal(day.end, Date.UTC(2026, 10, 29, 13)); assert.equal(day.buckets[22].stories, 1, '11:30 is in the 11:00 hour'); assert.equal(day.buckets[21].events, 1);
assert.equal(day.peak, 1);
const three = timelineModel(snapshot, captured, 72);
assert.equal(three.buckets.length, 24); assert.equal(three.step, 3 * 3_600_000); assert.equal(three.total, 3); assert.equal(three.older, 0);
assert.deepEqual(recordsBetween(snapshot, day.start, day.end).map(point => point.id), ['n1', 'q1'], 'newest first, inside the window only');

// Relations: recorded links over the stories here. A link only one story here has is not a relation on this map.
const story = (id: string, lat: number, lng: number, at: number) => ({ id, title: id, lat, lng, at });
const groups = relationGroups([
  { id: 'nato', label: 'NATO', kind: 'organization', reviewStatus: 'unreviewed', relations: ['mentions'], stories: ['tokyo', 'paris', 'rome', 'gone'], total: 4 },
  { id: 'solo', label: 'Solo', kind: 'topic', reviewStatus: 'unreviewed', relations: ['tagged_with'], stories: ['paris', 'gone'], total: 2 }],
  [story('paris', 48.9, 2.4, 3), story('rome', 41.9, 12.5, 2), story('tokyo', 35.7, 139.7, 1)]);
assert.deepEqual(groups.map(group => group.id), ['nato']); assert.deepEqual(groups[0].stories.map(row => row.id), ['paris', 'rome', 'tokyo']); assert.equal(groups[0].places, 3);
assert.deepEqual(groups[0].lines.map(([from, to]) => `${from.id}-${to.id}`), ['paris-rome', 'paris-tokyo'], 'the shortest joining lines, not every pair (Paris to Tokyo is about 9,710 km, Rome to Tokyo 9,860 km)');
assert.deepEqual(joinPlaces([story('a', 10, 10, 1), story('b', 10.001, 10.001, 1)]), [], 'two stories in one place need no line');

// The links shown beside the globe: subjects before topics, two places or more, never a place.
const line = (id: string, kind: string, count: number, places = 2) => ({ id, label: id, kind, reviewStatus: 'unreviewed', stories: Array.from({ length: count }, (_, index) => story(`${id}${index}`, index, index, 0)), places, lines: places > 1 ? [[story('x', 0, 0, 0), story('y', 1, 1, 0)] as [ReturnType<typeof story>, ReturnType<typeof story>]] : [] });
assert.deepEqual(leadingRelations([line('Politics', 'topic', 40), line('Iran', 'place', 30), line('NATO', 'organization', 4), line('Local', 'person', 9, 1), line('Houthis', 'organization', 11)]).map(group => group.id), ['Houthis', 'NATO', 'Politics']);
assert.equal(leadingRelations([line('a', 'person', 3), line('b', 'person', 3)], 1).length, 1);

const middle = placesCentre([{ lat: 0, lng: 170 }, { lat: 0, lng: -170 }])!;
assert.ok(Math.abs(Math.abs(middle.lng) - 180) < 1e-6 && Math.abs(middle.lat) < 1e-6, 'across the antimeridian, not at 0 degrees');
assert.equal(placesCentre([{ lat: 0, lng: 0 }, { lat: 0, lng: 180 }]), null, 'places that surround the globe have no middle'); assert.equal(placesCentre([]), null);

assert.equal(answerExcerpt('## Title\n\nChips are **tight** [C1][C2]. See [the report](https://x.test/a). \n\n```json\n{"a":1}\n```\n- First\n- Second'), 'Chips are tight. See the report. First Second');
// No cut-off text (owner, 4 Dec 2026): never an ellipsis; a long first sentence stays whole.
assert.ok(!answerExcerpt('Word '.repeat(200)).includes('…'));
assert.equal(answerExcerpt(`${'Long words '.repeat(40)}end. Next sentence.`), `${'Long words '.repeat(40)}end.`, 'a long first sentence is kept whole'); assert.ok(answerExcerpt('A sentence that is reasonably long for a cut to land after it, you see. '.repeat(9)).endsWith('.'));
console.log('askMapViewModel: ok');
