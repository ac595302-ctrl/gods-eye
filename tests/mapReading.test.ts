import assert from 'node:assert/strict';
import { readingPlace } from '../src/platform/readingList';
import { clusterReading, filterNearbyStories, inReadingList, newsReaderArticle, orderNearbyStories, readable, storyCluster } from '../src/features/world-map/ui/newsReader';

// The stories of one place on the map, read one after the other (owner, 25 Dec 2026).
const story = (id: string, extra: object = {}) => ({ id, title: `Story ${id}`, summary: '', source: 'Desk', url: `https://news.test/${id}`, timestamp: Date.parse('2026-12-24T10:00:00Z'), lat: 40, lng: -90, locationName: 'North America', region: 'north-america', priority: 'normal', sourceType: 'unified-news', ...extra }) as any;
const photo = 'https://img.test/a.jpg';
const members = [story('a'), story('b', { image: photo }), story('c', { url: undefined }), story('d', { image: photo }), story('b2', { url: 'https://news.test/b', image: photo })];
const marker = { newsGeoPoint: { ...members[1], title: '5 nearby stories · Story b', clusterMembers: members } };

const cluster = storyCluster(marker)!;
assert.equal(cluster.place, 'North America');
assert.equal(storyCluster({ newsGeoPoint: members[0], newsCluster: cluster }), cluster, 'a chosen story keeps its cluster');
assert.equal(storyCluster({ newsGeoPoint: members[0] }), null, 'a story alone has no list');

const chosen: string[] = [];
const from = clusterReading(cluster, member => chosen.push(member.id));
const opened = inReadingList(newsReaderArticle(marker), from) as any;
assert.equal(opened.title, 'Story b', 'the marker opens as its story, not with the words of the group');
const place = readingPlace(opened.readingList, opened)!;
assert.deepEqual([place.label, place.index + 1, place.count], ['North America', 1, 3], 'the order of the board: photos first; each address once; a story without an address is left out');
assert.equal(place.next?.title, 'Story d');
assert.equal(place.previous, undefined);
assert.equal((place.next as any).link, 'https://news.test/d', 'the next story is complete: the reader opens it as it is');
place.onOpen?.(place.next!);
assert.deepEqual(chosen, ['d'], 'the map card goes along');
assert.equal(readingPlace(opened.readingList, readingPlace(opened.readingList, place.next)!.next)?.next, undefined, 'the last story ends the list');

const alone = inReadingList(newsReaderArticle({ newsGeoPoint: members[0] })) as any;
assert.equal(alone.readingList, undefined);
assert.equal(readable([{ url: '' }, { url: 'x' }, { url: 'x' }]).length, 1);
assert.equal(orderNearbyStories(members).length, 4, 'the board counts repeated source URLs only once');
const varied = [story('x', { source: 'Busy Desk', image: photo }), story('y', { source: 'Busy Desk', image: photo }),
  story('z', { source: 'Publisher Delta', summary: 'The bridge contract is public' })];
assert.deepEqual(orderNearbyStories(varied).map(point => point.id), ['x','z','y'], 'different desks each get a turn');
assert.deepEqual(filterNearbyStories(varied, 'Publisher "bridge contract"').map(point => point.id), ['z']);
assert.deepEqual(filterNearbyStories(varied, 'STORY Y').map(point => point.id), ['y']);
console.log('The reader goes through the stories of one place on the map.');
