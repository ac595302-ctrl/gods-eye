import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The universal geolocator (17 Dec 2026): videos and posts are placed by the words they say, with the same resolver as
// News, and keep that answer on their own Memory record; radio stations keep the directory's listed location, labelled
// as the station's, never as an event place. Record places read media places from the record itself.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-media-places-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'memory') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { createArticlePlaceService } = await import('../src/features/world-map/server/articlePlaceRoutes');
const { videoPlaceItem, socialPostPlaceItem, socialPostPlaceKey, stationListedPlace } = await import('../src/features/world-map/runtime/geographic-data/mediaPlaces');
const { retainVideos } = await import('../src/features/global-feed/server/video/videoMemory');
const { retainBlueskyPosts } = await import('../src/features/global-feed/server/social/blueskyMemory');
const { retainRadioStations } = await import('../src/features/global-feed/server/radio/radioMemory');
const { countryArea, publisherArea } = await import('../src/features/world-map/server/sourceArea');
const { BLUESKY_ACCOUNTS, labelPostView } = await import('../src/features/global-feed/server/social/blueskyFeed');
const { X_PUBLISHERS } = await import('../src/features/global-feed/server/social/xFeed');
const { recordPlaceFrom } = await import('../src/shared/memoryRecordPlaces');

const store = new IntelRuntimeStore(path.join(root, 'memory.sqlite'));
const service = createArticlePlaceService({ store: () => store, releaseAfterMs: 50 });
try {
  const video = (id: string, title: string, description: string) => ({ schema: 'gods-eye.video.v1', key: `video:youtube:${id}`, platform: 'youtube', platformId: id,
    url: `https://www.youtube.com/watch?v=${id}`, title, description, hashtags: [], thumbnail: '', channel: { id: 'chan1', name: 'Example News', url: 'https://www.youtube.com/@example' },
    publishedAt: '2026-12-17T10:00:00.000Z', live: 'unknown', categories: [], source: 'YouTube channel feed', licence: 'platform-terms' }) as any;
  const flood = video('flood1', 'Flooding hits Valencia as storm lingers', 'Rescue teams in Valencia, Spain worked through the night.');
  const review = video('laptops1', 'Best gaming laptops of 2026 reviewed', 'We test twelve machines.');
  const videoPlaces = await service.places([flood, review].map(videoPlaceItem));
  assert.equal(videoPlaces[flood.key]?.status, 'resolved');
  assert.equal(videoPlaces[flood.key]?.place?.label, 'Valencia', 'a video is placed where its words say');
  assert.equal(videoPlaces[review.key]?.status, 'unresolved', 'a video that names no place stays unplaced');
  assert.equal(videoPlaceItem({ ...flood, channel: { name: 'Nairobi Daily' } }).source, 'Nairobi Daily', 'the channel is context, sent apart from the words');

  const kept = retainVideos(store, [flood, review], 'seen', videoPlaces);
  const [floodRecord, reviewRecord] = store.listWorldMemoryObjectsByIds([kept.ids.get(flood.key)!, kept.ids.get(review.key)!]) as any[];
  assert.equal(floodRecord.metadata.articlePlace.place.label, 'Valencia', 'the place is kept on the video record');
  assert.equal(reviewRecord.metadata.articlePlace.status, 'unresolved', 'an unresolved answer is kept as checked');
  assert.equal(recordPlaceFrom(floodRecord, floodRecord.metadata.articlePlace)?.label, 'Valencia', 'record places read a video place');
  assert.equal(recordPlaceFrom(reviewRecord, reviewRecord.metadata.articlePlace), null, 'no point for an unplaced video');

  const post = { id: 'at://did:plc:example/app.bsky.feed.post/p1', url: 'https://bsky.app/profile/example/post/p1', handle: 'example.com', publisher: 'Example', lean: 'center', bias: 'center',
    text: 'Election officials in Nairobi begin the count.', createdAt: '2026-12-17T09:00:00.000Z', likes: 1, reposts: 0, replies: 0 } as any;
  assert.equal(socialPostPlaceItem(post).key, socialPostPlaceKey(post));
  const postPlaces = await service.places([socialPostPlaceItem(post)]);
  const postIds = retainBlueskyPosts(store, [post], postPlaces);
  const [postRecord] = store.listWorldMemoryObjectsByIds([postIds.get(post.id)!]) as any[];
  assert.equal(postRecord.metadata.articlePlace.place.label, 'Nairobi', 'a post keeps the place its words name');

  // The source can supply a country without supplying the location of a story.
  for (const account of [...BLUESKY_ACCOUNTS, ...X_PUBLISHERS]) {
    const area = publisherArea(account.name);
    assert.equal(area?.basis, 'publisher-country', account.name);
    assert.equal(area?.eventLocation, false);
    assert.ok(area && Math.abs(area.lat) <= 90 && Math.abs(area.lng) <= 180);
  }
  const view = { uri: 'at://did:plc:example/app.bsky.feed.post/p2', record: { text: 'A new edition of the quiz', createdAt: post.createdAt } };
  const known = labelPostView({ ...view, author: { handle: 'marketwatch.com' } });
  assert.equal(known?.sourceArea?.countryCode, 'US');
  assert.equal(publisherArea('The Guardian')?.countryCode, 'GB');
  assert.equal(publisherArea('The Free Press')?.countryCode, 'US');
  assert.equal(labelPostView({ ...view, author: { handle: 'example.test', displayName: 'MarketWatch' } })?.sourceArea, undefined);
  assert.equal(countryArea('Kenya', 'station-country', 'US'), undefined, 'conflicting metadata cannot supply a country');
  assert.equal(countryArea('Atlantis', 'channel-country'), undefined);
  assert.ok(known);
  const checked = await service.places([socialPostPlaceItem(known)]);
  const saved = retainBlueskyPosts(store, [known], checked);
  const [broad] = store.listWorldMemoryObjectsByIds([saved.get(known.id)!]) as any[];
  assert.equal(broad.metadata.sourceArea.countryCode, 'US');
  assert.equal(recordPlaceFrom(broad, broad.metadata.articlePlace), null);
  const listed = { schema: 'gods-eye.radio-station/v1', id: '11111111-2222-3333-4444-555555555555', name: 'Example Radio', stream: 'https://example.com/live', homepage: 'https://example.com',
    favicon: '', tags: ['news'], country: 'Kenya', countryCode: 'KE', language: 'english', codec: 'MP3', bitrate: 128, votes: 3, place: { lat: -1.29, lng: 36.82 } } as any;
  const unlisted = { ...listed, id: '66666666-7777-8888-9999-000000000000', name: 'Nowhere Radio', place: { lat: 0, lng: 0 } };
  assert.equal(stationListedPlace(unlisted), undefined, '0,0 is the directory empty value');
  const stationIds = retainRadioStations(store, [listed, unlisted]);
  const again = retainRadioStations(store, [listed, unlisted]);
  assert.deepEqual([...again.values()].sort(), [...stationIds.values()].sort(), 'a station keeps one record');
  const [stationRecord, unlistedRecord] = store.listWorldMemoryObjectsByIds([stationIds.get(listed.id)!, stationIds.get(unlisted.id)!]) as any[];
  assert.deepEqual({ basis: stationRecord.metadata.stationPlace.basis, eventLocation: stationRecord.metadata.stationPlace.eventLocation, lat: stationRecord.metadata.stationPlace.lat },
    { basis: 'directory_listed_station_location', eventLocation: false, lat: -1.29 }, 'a station keeps its listed location, never as an event place');
  assert.equal(unlistedRecord.metadata.stationPlace, undefined);
  assert.equal(unlistedRecord.metadata.sourceArea.countryCode, 'KE');
  assert.equal(unlistedRecord.metadata.sourceArea.eventLocation, false);
  assert.equal(recordPlaceFrom(stationRecord, stationRecord.metadata.articlePlace ?? null), null, 'a station location is not an event place');
  console.log('media places: videos and posts placed by their words and kept on their records; stations keep their listed location only');
} finally { service.stop(); store.close?.(); fs.rmSync(root, { recursive: true, force: true }); }
