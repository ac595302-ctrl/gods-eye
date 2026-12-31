import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { registerVideoRoutes } from '../src/features/global-feed/server/video/videoRoutes';
import { arrangeVideos } from '../src/features/global-feed/server/video/videoArrangement';
import { CURATED_CHANNELS, channelsFor, type VideoItem } from '../src/features/global-feed/shared/videoFeed';

// Watch list (owner, 24 Nov 2026: slow, ALL "keeps sports", no pages). SYNTHETIC feeds; no network.
const video = (channel: { id: string; name: string; categories: string[] }, n: number, minutesAgo: number): VideoItem => ({ schema: 'gods-eye.video.v1', key: `video:youtube:${channel.id.slice(-6)}${String(n).padStart(5, '0')}`,
  platform: 'youtube', platformId: `${channel.id.slice(-6)}${String(n).padStart(5, '0')}`, url: 'https://www.youtube.com/watch?v=x', title: `${channel.name} ${n}`, description: '', hashtags: [],
  channel: { id: channel.id, name: channel.name, url: '' }, publishedAt: new Date(Date.UTC(2026, 10, 24, 12) - minutesAgo * 60_000).toISOString(), live: 'unknown', categories: channel.categories as any, source: 'test', licence: 'platform-terms' });

// ALL: sports channels post far more often, yet each section takes its turn.
const nfl = { id: 'UCnfl0000000000000000001', name: 'NFL', categories: ['SPORTS'] }, reuters = { id: 'UCreu0000000000000000001', name: 'Reuters', categories: ['WORLD', 'FINANCE'] };
const verge = { id: 'UCver0000000000000000001', name: 'The Verge', categories: ['TECHNOLOGY'] };
const busy = [...Array.from({ length: 20 }, (_, i) => video(nfl, i, i)), video(reuters, 1, 300), video(reuters, 2, 310), video(verge, 1, 400)];
const all = arrangeVideos(busy, 'ALL');
assert.deepEqual(all.slice(0, 3).map((item) => item.channel.name), ['Reuters', 'The Verge', 'NFL'], 'one from each section in turn, newest first within it');
assert.equal(all.length, busy.length, 'nothing is dropped');
// Any category: at most four of one channel per page; the rest move to the next page.
const nba = { id: 'UCnba0000000000000000001', name: 'NBA', categories: ['SPORTS'] };
const sports = arrangeVideos([...busy.filter((item) => item.channel.name === 'NFL'), ...Array.from({ length: 8 }, (_, i) => video(nba, i, 100 + i))], 'SPORTS', 10, 4);
assert.equal(sports.slice(0, 10).filter((item) => item.channel.name === 'NFL').length, 6, 'NFL gives way while NBA has videos, then the page is filled');
assert.equal(sports.slice(0, 10).filter((item) => item.channel.name === 'NBA').length, 4);
assert.equal(arrangeVideos(busy.filter((item) => item.channel.name === 'NFL'), 'SPORTS', 10, 4).length, 20, 'a single channel still fills its pages');

// Over HTTP: channels are read once and shared by every category; pages of 30; Memory IDs join after retention.
const reads = new Map<string, number>();
const feed = (channelId: string) => {
  const channel = CURATED_CHANNELS.find((entry) => entry.id === channelId)!;
  const entries = Array.from({ length: 15 }, (_, i) => `<entry><yt:videoId>${channelId.slice(-6)}${String(i).padStart(5, '0')}</yt:videoId><title>${channel.name} ${i}</title><link rel="alternate" href="https://www.youtube.com/watch?v=x"/><published>${new Date(Date.UTC(2026, 10, 24, 12) - i * 3_600_000).toISOString()}</published><media:group><media:description>Story ${i}</media:description></media:group></entry>`).join('');
  return `<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/"><title>${channel.name}</title>${entries}</feed>`;
};
const app = express(), allow: express.RequestHandler = (_req, _res, next) => next(), store = new IntelRuntimeStore(':memory:');
app.use(express.json());
registerVideoRoutes(app, { read: allow, mutate: allow, store: () => store, getEnv: () => undefined,
  safeFetch: async (url) => { const id = new URL(url).searchParams.get('channel_id') || ''; reads.set(id, (reads.get(id) || 0) + 1); return { response: new Response(feed(id), { status: 200 }) } as any; } });
const server = app.listen(0), base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const list = (category: string, page = 0) => fetch(`${base}/api/global-feed/videos?category=${category}&page=${page}`).then((response) => response.json() as Promise<any>);
try {
  const sportsRead = await list('SPORTS');
  assert.equal(sportsRead.items.length, 30); assert.equal(sportsRead.total, channelsFor('SPORTS').length * 15); assert.equal(sportsRead.pages, Math.ceil(sportsRead.total / 30));
  const allRead = await list('ALL');
  assert.ok([...reads.values()].every((count) => count === 1), 'switching to ALL reuses the Sports channels already read');
  assert.equal(reads.size, CURATED_CHANNELS.length);
  assert.ok(allRead.items.slice(0, 10).filter((item: VideoItem) => item.categories[0] === 'SPORTS').length <= 2, 'ALL is not mostly sports');
  const second = await list('ALL', 1);
  assert.equal(second.page, 1); assert.notEqual(second.items[0].key, allRead.items[0].key);
  // Only what the operator saw joins Memory (owner, 24 Nov 2026): reading keeps nothing; a seen report keeps exactly those.
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(store.listWorldMemoryObjects({ subtypes: ['video'], limit: 5, includeTotal: false } as any).objects.length, 0, 'reading a list keeps no video');
  const seenKey = allRead.items[0].key;
  const accepted = await fetch(`${base}/api/global-feed/videos/seen`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [seenKey, 'video:youtube:neverShown1'] }) }).then((response) => response.json() as Promise<any>);
  assert.equal(accepted.accepted, 1, 'only a video this server showed is accepted');
  for (let i = 0; i < 200 && !(await list('ALL')).items[0].objectId; i++) await new Promise((resolve) => setTimeout(resolve, 20));
  const after = await list('ALL');
  assert.ok(after.items[0].objectId, 'the seen video gets its Memory ID');
  assert.ok(!after.items[1].objectId, 'an unseen video does not');
  console.log('Watch list: sections in turn for ALL, at most four per channel per page, channels read once across categories, pages of 30, Memory only for seen videos.');
} finally { server.close(); store.close?.(); }
