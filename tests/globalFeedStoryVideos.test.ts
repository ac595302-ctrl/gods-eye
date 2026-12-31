import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { matchStoryVideos, samePublisher } from '../src/features/global-feed/shared/storyVideos';
import type { VideoItem } from '../src/features/global-feed/shared/videoFeed';

// Coverage Lens newsroom (owner, 24 Nov 2026): videos about a story, the story's own publishers first; a same-publisher
// video the operator sees is linked to that publisher's article. SYNTHETIC videos and feeds; no network.
const video = (id: string, channel: string, title: string, publishedAt = '2026-11-24T10:00:00Z'): VideoItem => ({ schema: 'gods-eye.video.v1', key: `video:youtube:${id}`, platform: 'youtube', platformId: id,
  url: `https://www.youtube.com/watch?v=${id}`, title, description: '', hashtags: [], channel: { id: 'UC' + channel.replace(/\W/g, '').padEnd(22, 'x').slice(0, 22), name: channel, url: '' }, publishedAt, live: 'unknown', categories: ['WORLD'], source: 'test', licence: 'platform-terms' });
const story = [{ title: 'Port strike halts container traffic in Rotterdam', publisher: 'Reuters', publishedAt: '2026-11-24T08:00:00Z', link: 'https://www.reuters.com/world/port-strike-rotterdam/' },
  { title: 'Rotterdam port strike: container ships wait offshore', publisher: 'BBC News', publishedAt: '2026-11-24T09:00:00Z' }];
assert.ok(samePublisher('Reuters', 'Reuters') && samePublisher('BBC News', 'BBC') && samePublisher('CNBC Television', 'CNBC'));
assert.ok(!samePublisher('NBC News', 'CNBC') && !samePublisher('AP', 'AP News'), 'no loose or tiny-name matches');
const matches = matchStoryVideos(story, [
  video('aaaaaaaaaa1', 'Sky News', 'Rotterdam port strike: container traffic halted'),
  video('aaaaaaaaaa2', 'Reuters', 'Rotterdam port strike stops container traffic'),
  video('aaaaaaaaaa3', 'Reuters', 'Markets close higher on Tuesday'),
  video('aaaaaaaaaa4', 'BBC News', 'Rotterdam port strike explained', '2026-10-01T00:00:00Z'),
]);
assert.deepEqual(matches.map((match) => [match.item.platformId, match.samePublisher]), [['aaaaaaaaaa2', 'Reuters'], ['aaaaaaaaaa1', null]],
  'the story\'s own publisher first; an unrelated title and a video from weeks before are left out');
assert.deepEqual(matches[0].articleLinks, ['https://www.reuters.com/world/port-strike-rotterdam/']);

// Over HTTP with real Memory: the match is free; a seen same-publisher video is kept and linked to the article record.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-story-videos-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'memory') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { registerVideoRoutes } = await import('../src/features/global-feed/server/video/videoRoutes');
const { CURATED_CHANNELS } = await import('../src/features/global-feed/shared/videoFeed');
const store = new IntelRuntimeStore(path.join(root, 'memory.sqlite'));
const observed = store.ingestCanonicalNewsObservation({ provider: 'rss', producerId: 'synthetic-story-videos', url: story[0].link!, title: story[0].title, summary: story[0].title, content: story[0].title, publisher: 'Reuters', topic: 'WORLD' });
store.reviewCanonicalNewsProjection(observed.projection.id, { decision: 'approve', reason: 'Synthetic qualification.' });
store.promoteCanonicalNewsProjection(observed.projection.id, { reason: 'Real source admission path.' });
const article = store.resolveCanonicalFeedReferences([{ id: '', url: story[0].link! }])[0] as any;
const reuters = CURATED_CHANNELS.find((channel) => /reuters/i.test(channel.name)) || CURATED_CHANNELS[0];
const urls: string[] = [];
const feed = (channelId: string) => {
  const channel = CURATED_CHANNELS.find((entry) => entry.id === channelId)!;
  const title = channelId === reuters.id ? 'Rotterdam port strike stops container traffic' : `${channel.name} morning bulletin`;
  return `<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/"><title>${channel.name}</title><entry><yt:videoId>${channelId.slice(-11)}</yt:videoId><title>${title}</title><link rel="alternate" href="https://www.youtube.com/watch?v=x"/><published>2026-11-24T10:00:00+00:00</published><author><name>${channel.name}</name></author><media:group><media:description></media:description></media:group></entry></feed>`;
};
const app = express(); app.use(express.json());
const allow: express.RequestHandler = (_req, _res, next) => next();
registerVideoRoutes(app, { read: allow, mutate: allow, store: () => store, getEnv: () => undefined, channelsFile: path.join(root, 'channels.json'), settingsFile: path.join(root, 'settings.json'),
  safeFetch: async (url) => { urls.push(url); const id = new URL(url).searchParams.get('channel_id') || ''; return { response: new Response(feed(id), { status: 200 }) } as any; } });
const server = app.listen(0), base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
try {
  const post = (body: unknown) => fetch(`${base}/api/global-feed/videos/story`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() as any }));
  const found = await post({ articles: [{ ...story[0], publisher: reuters.name }, story[1]] });
  assert.equal(found.status, 200);
  assert.ok(urls.every((url) => !url.includes('googleapis')), 'the match itself spends no YouTube units');
  const own = found.body.videos.find((item: any) => item.channel.id === reuters.id);
  assert.ok(own && own.match.samePublisher, 'the publisher\'s own video on the story is found and marked');
  assert.equal((await post({ articles: [], search: true })).status, 400);
  assert.equal((await post({ articles: story, search: true })).body.problem, 'no_key', 'a YouTube search for the story needs the key');
  await fetch(`${base}/api/global-feed/videos/seen`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [own.key] }) });
  const db = (store as any).db;
  let links: any[] = [];
  for (let i = 0; i < 100 && !links.length; i++) { await new Promise((resolve) => setTimeout(resolve, 20)); links = db.prepare("SELECT source_object_id s, target_object_id t, description d FROM intel_world_memory_relations WHERE relation_type='linked_to' AND deleted_at IS NULL").all(); }
  assert.equal(links.length, 1, 'the seen same-publisher video is linked once');
  assert.equal(links[0].t, article.objectId, 'to the article record already in Memory');
  assert.match(links[0].d, /matching title words/, 'and the link says it is a title match');
  // With the key, an explicit search also returns YouTube's own results for the headline, apart from the matches.
  const keyed = express(); keyed.use(express.json());
  registerVideoRoutes(keyed, { read: allow, mutate: allow, store: () => store, getEnv: (name) => name === 'YOUTUBE_API_KEY' ? 'test-key' : undefined, channelsFile: path.join(root, 'channels2.json'), settingsFile: path.join(root, 'settings2.json'),
    safeFetch: async (url) => {
      if (url.includes('/youtube/v3/search')) return { response: new Response(JSON.stringify({ items: [{ id: { videoId: 'ytHEADLINE1' }, snippet: { channelId: 'UCother00000000000000001', channelTitle: 'A24com', title: 'Así comenzó la toma de rehenes en Colombia', description: '', publishedAt: '2026-11-24T09:00:00Z', liveBroadcastContent: 'none' } }] }), { status: 200 }) } as any;
      if (url.includes('/youtube/v3/videos')) return { response: new Response(JSON.stringify({ items: [] }), { status: 200 }) } as any;
      const id = new URL(url).searchParams.get('channel_id') || ''; return { response: new Response(feed(id), { status: 200 }) } as any; } });
  const keyedServer = keyed.listen(0), keyedBase = `http://127.0.0.1:${(keyedServer.address() as AddressInfo).port}`;
  try {
    const searchedStory = await fetch(`${keyedBase}/api/global-feed/videos/story`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ articles: story, search: true }) }).then((response) => response.json() as Promise<any>);
    assert.equal(searchedStory.searched, true);
    assert.deepEqual(searchedStory.youtube.map((item: any) => [item.platformId, item.match.samePublisher, item.match.shared.length]), [['ytHEADLINE1', null, 0]], 'a result sharing one word is shown apart, unmatched, not linked');
  } finally { keyedServer.close(); }
  console.log('Story videos: deterministic title-and-time match, own publishers first, free without a search, linked to the article when seen.');
} finally { server.close(); store.close?.(); fs.rmSync(root, { recursive: true, force: true }); }
