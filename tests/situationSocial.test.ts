import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { WorldMemoryObject } from '../src/types/worldMemory';
import { canonicalObjectId } from '../src/platform/memory/server/identity/canonicalObjectId';
import { BLUESKY_ACCOUNTS, registerBlueskyRoutes } from '../src/features/global-feed/server/social/blueskyFeed';
import { situationPostFromMemory } from '../src/features/global-feed/server/social/situationSocial';
import { ARTICLE_PLACE_SCHEMA, ARTICLE_PLACE_RESOLVER_VERSION, type ArticlePlaceResult } from '../src/features/world-map/runtime/geographic-data/articlePlace';
import { socialPostPlaceKey } from '../src/features/world-map/runtime/geographic-data/mediaPlaces';

const area = { west: -85, east: -74, south: 19, north: 24 };
const watch = { area, place: { label: 'Cuba', country: 'Cuba', countryCode: 'CU', kind: 'country', lat: 22, lng: -79, area, range: 1_000_000, aliases: ['República de Cuba'] }, words: [] };
const id = 'at://did:plc:example/app.bsky.feed.post/held', key = socialPostPlaceKey({ id });
const createdAt = '2026-12-23T16:00:00Z';
const articlePlace: ArticlePlaceResult = {
  schemaVersion: ARTICLE_PLACE_SCHEMA, resolverVersion: ARTICLE_PLACE_RESOLVER_VERSION,
  basis: 'source_supported_place_mention', eventLocation: false, inputDigest: 'held', status: 'resolved',
  place: { label: 'Havana', lat: 23.13, lng: -82.38, region: 'latin-america', precision: 'city', confidence: 0.9, method: 'deterministic', evidence: ['Havana'], spans: [] },
};
const retained = {
  id: canonicalObjectId(key), canonicalKey: key, subtype: 'social_post', sensitivity: 'public', quarantineStatus: 'clear', reviewStatus: 'unreviewed',
  identifiers: { blueskyUri: id }, description: 'Bluesky post by Example at 2026-12-23.\nPort activity in Havana\n0 likes, 0 reposts, 0 replies when read.',
  metadata: { sourceApp: 'global-feed', originSourceId: 'receipt', url: 'https://bsky.app/profile/example/post/held', publisher: 'Example', publishedAt: createdAt, articlePlace },
} as unknown as WorldMemoryObject;
assert.equal(situationPostFromMemory(retained)?.text, 'Port activity in Havana');
assert.equal(situationPostFromMemory(retained)?.articlePlace?.place?.lat, 23.13);
assert.equal(situationPostFromMemory({ ...retained, deletedAt: createdAt }), null);
assert.equal(situationPostFromMemory({ ...retained, sensitivity: 'sensitive' }), null);

const app = express();
app.use(express.json());
let reads = 0, found = false;
const keep: string[] = [], localQueries: string[] = [];
const publisher = BLUESKY_ACCOUNTS[0];
assert.ok(publisher);
registerBlueskyRoutes(app, (_req, _res, next) => next(), async url => {
  reads++;
  const parsed = new URL(url);
  assert.ok(parsed.searchParams.get('actor'), 'only the existing public publisher read is allowed');
  assert.equal(parsed.searchParams.has('q'), false, 'private situation terms never leave the app');
  if (parsed.searchParams.get('actor') !== publisher.handle) throw Error('Synthetic account unavailable');
  return { feed: Array.from({ length: 100 }, (_, i) => ({ post: {
    uri: `at://did:plc:example/app.bsky.feed.post/post${i}`, author: { handle: publisher.handle, did: 'did:plc:example' },
    record: { text: i === 75 && found ? 'Cuba port activity' : `Unrelated story ${i}`, createdAt: new Date(Date.parse(createdAt) - i * 60_000).toISOString() },
  } })) };
}, {
  situationPosts: async query => { localQueries.push(query); return [retained, { ...retained, sensitivity: 'sensitive' }]; },
  retain: posts => { keep.push(...posts.map(post => post.id)); return new Map(); },
});
const server = app.listen(0), base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/social/bluesky';
const params = new URLSearchParams({ scope: 'map-situation', mode: 'live', networks: 'all', watch: JSON.stringify(watch) });
const call = async (url: string, init?: RequestInit) => { const response = await fetch(base + url, init); return { status: response.status, body: await response.json() as any }; };
try {
  // The balanced public shelf has zero posts when two political-rating groups fail.
  assert.equal((await call('')).body.posts.length, 0);
  assert.equal((await call('?scope=map')).body.posts.length, 18, 'the geographic feed still has public posts');
  const cold = await call('?' + params);
  assert.equal(cold.status, 200);
  assert.ok(!cold.body.posts.some((post: { text: string }) => post.text.includes('Cuba')));
  const before = reads;
  found = true;
  params.set('refresh', '1');
  const refreshed = await call('?' + params);
  assert.ok(reads > before, 'an explicit refresh reaches the public provider');
  const match = refreshed.body.posts.find((post: { text: string }) => post.text === 'Cuba port activity');
  assert.ok(match, 'relevant post far beyond page zero is served despite missing political-rating groups');
  assert.equal(refreshed.body.posts.length, 80, 'candidate lookup remains bounded');
  assert.equal((await call('/seen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [match.id] }) })).body.accepted, 1);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.ok(keep.includes(match.id), 'the existing seen route admits the map post to Memory');

  params.set('mode', 'retained');
  const kept = await call('?' + params);
  assert.equal(kept.body.posts.length, 1);
  assert.equal(kept.body.posts[0].objectId, retained.id);
  assert.equal(kept.body.posts[0].articlePlace.place.label, 'Havana');
  assert.ok(localQueries.includes('Havana') && localQueries.includes('Cuba'));
  console.log('Focused Social: full local public pool, explicit refresh, canonical retained record and seen intake.');
} finally { server.close(); }
