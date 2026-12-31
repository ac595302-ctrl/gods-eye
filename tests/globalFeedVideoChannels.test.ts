import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { createFollowedChannels, MAX_FOLLOWED, parseChannelInput } from '../src/features/global-feed/server/video/followedChannels';
import { registerVideoRoutes } from '../src/features/global-feed/server/video/videoRoutes';
import { CURATED_CHANNELS } from '../src/features/global-feed/shared/videoFeed';

// Followed channels and YouTube search (owner, 24 Nov 2026: "I can't add any channels", "the YouTube tab can't
// search"). SYNTHETIC network: one followed channel's public feed, YouTube Data API search/videos/channels answers.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ge-video-channels-'));
try {
  const own = 'UC' + 'a'.repeat(22), other = 'UC' + 'b'.repeat(22);
  assert.deepEqual(parseChannelInput(own), { id: own });
  assert.deepEqual(parseChannelInput(`https://www.youtube.com/channel/${own}/videos`), { id: own });
  assert.deepEqual(parseChannelInput('youtube.com/@NFL'), { handle: '@NFL' });
  assert.deepEqual(parseChannelInput('@espn'), { handle: '@espn' });
  for (const bad of ['https://evil.example/channel/' + own, 'UCshort', 'just words', '']) assert.equal(parseChannelInput(bad), null, bad);

  const store = createFollowedChannels(path.join(dir, 'store.json'));
  for (let index = 0; index < MAX_FOLLOWED; index += 1) store.add({ id: 'UC' + String(index).padStart(22, '0'), name: `Channel ${index}`, categories: ['SPORTS'] });
  assert.throws(() => store.add({ id: own, name: 'One more', categories: ['WORLD'] }), /most this keeps/, 'the list is bounded');
  assert.equal(store.remove('UC' + '0'.padStart(22, '0')), true);
  assert.equal(store.list().length, MAX_FOLLOWED - 1);
  fs.writeFileSync(path.join(dir, 'store.json'), '{not json');
  assert.deepEqual(store.list(), [], 'a damaged file reads as empty');

  const feed = (id: string, title: string) => `<feed><entry><id>yt:video:abcDEF12345</id><yt:videoId>abcDEF12345</yt:videoId><yt:channelId>${id}</yt:channelId>
<title>${title}</title><link rel="alternate" href="https://www.youtube.com/watch?v=abcDEF12345"/><author><name>Giants Film Room</name></author>
<published>2026-11-23T23:02:52+00:00</published><updated>2026-11-24T06:37:43+00:00</updated>
<media:group><media:thumbnail url="https://i2.ytimg.com/vi/abcDEF12345/hqdefault.jpg" width="480" height="360"/><media:description>Breakdown. #NYG</media:description></media:group></entry></feed>`;
  const env: Record<string, string | undefined> = {}, urls: string[] = [];
  const json = (body: unknown, status = 200) => ({ response: new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }) });
  const app = express();
  app.use(express.json());
  const allow: express.RequestHandler = (_req, _res, next) => next();
  const memory = new IntelRuntimeStore(':memory:');
  registerVideoRoutes(app, { read: allow, mutate: allow, store: () => memory, getEnv: (name) => env[name], channelsFile: path.join(dir, 'channels.json'), settingsFile: path.join(dir, 'video-settings.json'),
    safeFetch: async (url) => {
      urls.push(url);
      if (url.includes(`channel_id=${own}`)) return { response: new Response(feed(own, 'Giants defense film session'), { status: 200 }) };
      if (url.startsWith('https://www.googleapis.com/youtube/v3/channels')) return json({ items: [{ id: other, snippet: { title: 'Handle Channel' } }] });
      if (url.startsWith('https://www.googleapis.com/youtube/v3/search') && new URL(url).searchParams.get('type') === 'channel') return json({ items: [{ id: { kind: 'youtube#channel', channelId: other }, snippet: { channelId: other, channelTitle: 'Handle Channel', title: 'Handle Channel', description: 'Film breakdowns', thumbnails: {} } }], pageInfo: { totalResults: 1 } });
      if (url.startsWith('https://www.googleapis.com/youtube/v3/search') && new URL(url).searchParams.get('type') === 'playlist') return json({ items: [{ id: { kind: 'youtube#playlist', playlistId: 'PLfilmroom0001' }, snippet: { channelId: other, channelTitle: 'Handle Channel', title: 'Season film', thumbnails: {} } }] });
      if (url.startsWith('https://www.googleapis.com/youtube/v3/playlistItems')) return json({ items: [{ snippet: { title: 'Week 1 film', channelId: other, videoOwnerChannelId: other, videoOwnerChannelTitle: 'Handle Channel', description: '' }, contentDetails: { videoId: 'plVIDEO0001', videoPublishedAt: '2026-11-01T00:00:00Z' } },
        { snippet: { title: 'Private video', channelId: other }, contentDetails: { videoId: 'plVIDEO0002' } }], nextPageToken: 'CAUQAA' });
      if (url.startsWith('https://www.googleapis.com/youtube/v3/search')) return json({ nextPageToken: 'CBQQAA', pageInfo: { totalResults: 4200 }, items: [{ id: { videoId: 'zyxWVU98765' }, snippet: { channelId: other, channelTitle: 'Handle Channel', title: 'Search hit', description: 'Found by search #NYG', publishedAt: '2026-11-24T01:00:00Z', liveBroadcastContent: 'none' } }] });
      if (url.startsWith('https://www.googleapis.com/youtube/v3/videos')) return json({ items: [] });
      return json({}, 404);
    } });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = (route: string, init?: RequestInit) => fetch(base + route, init).then(async (response) => ({ status: response.status, body: await response.json() as any }));
  const add = (input: string, category = 'SPORTS') => call('/api/global-feed/videos/channels', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input, category }) });
  try {
    assert.equal((await add('not a channel')).status, 400);
    const handle = await add('@giantsfilm');
    assert.deepEqual([handle.status, handle.body.problem], [409, 'no_key'], 'an @handle without the key says what to paste instead');
    assert.equal((await add(CURATED_CHANNELS[0].id)).status, 409, 'a curated channel is not added twice');
    const added = await add(`https://www.youtube.com/channel/${own}`);
    assert.deepEqual([added.status, added.body.channel.name, added.body.channel.categories, added.body.videos], [201, 'Giants Film Room', ['SPORTS'], 1], 'the channel is checked by reading its feed, named from it');
    assert.equal((await call('/api/global-feed/videos/channels')).body.followed[0].id, own);
    const own_ = await call(`/api/global-feed/videos/channel/${own}`);
    assert.deepEqual([own_.status, own_.body.items.map((item: any) => item.platformId)], [200, ['abcDEF12345']], 'a chosen channel reads its own feed');
    assert.equal((await call('/api/global-feed/videos/channel/UC' + 'z'.repeat(22))).status, 404, 'only channels in Watch');
    const sports = await call('/api/global-feed/videos?category=SPORTS');
    assert.ok(sports.body.items.some((item: any) => item.channel.id === own), 'Watch reads the followed channel in its section');

    const collected = await call('/api/global-feed/videos/search?q=giants%20film');
    assert.deepEqual([collected.status, collected.body.scope, collected.body.items.map((item: any) => item.platformId)], [200, 'collected', ['abcDEF12345']], 'without a key, search covers the videos already read');
    assert.ok(urls.every((url) => !url.includes('/youtube/v3/search')), 'no API search without a key');
    assert.equal((await call('/api/global-feed/videos/search?q=a')).status, 400);

    env.YOUTUBE_API_KEY = 'test-key';
    const found = await call('/api/global-feed/videos/search?q=giants');
    assert.deepEqual([found.body.scope, found.body.items[0].platformId, found.body.items[0].hashtags], ['youtube', 'zyxWVU98765', ['NYG']], 'with the key, search covers all of YouTube');
    assert.equal(found.body.quota.used, 101, 'a search costs 100 units plus one for the video details');
    // YouTube's own filters and pages (owner, 24 Nov 2026: "full parity with YouTube, almost").
    assert.deepEqual([found.body.nextPageToken, found.body.totalResults], ['CBQQAA', 4200]);
    const filtered = await call('/api/global-feed/videos/search?q=giants&order=date&duration=long&date=week&live=completed&captions=1&hd=1&pageToken=CBQQAA');
    const sent = new URL(urls.filter((url) => url.includes('/youtube/v3/search')).at(-1)!).searchParams;
    assert.deepEqual([sent.get('order'), sent.get('videoDuration'), sent.get('eventType'), sent.get('videoCaption'), sent.get('videoDefinition'), sent.get('pageToken'), sent.get('maxResults')],
      ['date', 'long', 'completed', 'closedCaption', 'high', 'CBQQAA', '25'], 'filters and the page token reach YouTube as its own parameters');
    assert.ok(Math.abs(Date.parse(sent.get('publishedAfter')!) - (Date.now() - 7 * 86_400_000)) < 60_000, 'this week = the last seven days');
    assert.equal(filtered.body.options.type, 'video');
    const lengthOnChannels = await call('/api/global-feed/videos/search?q=giants&type=channel&duration=short');
    assert.equal(lengthOnChannels.body.options.type, 'video', 'a video-only filter makes it a video search, as on YouTube');
    const channels = await call('/api/global-feed/videos/search?q=film&type=channel');
    assert.deepEqual(channels.body.channels.map((item: any) => [item.id, item.name]), [[other, 'Handle Channel']], 'channels are found as channels');
    const playlists = await call('/api/global-feed/videos/search?q=film&type=playlist');
    assert.equal(playlists.body.playlists[0].id, 'PLfilmroom0001');
    const playlist = await call('/api/global-feed/videos/playlist/PLfilmroom0001');
    assert.deepEqual([playlist.body.items.map((item: any) => item.platformId), playlist.body.nextPageToken], [['plVIDEO0001'], 'CAUQAA'], 'a playlist lists its public videos and continues by page');
    assert.equal((await call('/api/global-feed/videos/playlist/bad id')).status, 400);
    // The daily allowance can be raised to the key's 10,000 and is kept between runs.
    const raised = await call('/api/global-feed/videos/budget', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dailyUnits: 50_000 }) });
    assert.equal(raised.body.quota.budget, 10_000, 'never above the key\'s own 10,000');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'video-settings.json'), 'utf8')).dailyUnits, 10_000);
    assert.ok(urls.every((url) => !url.includes('test-key')), 'the key travels in the header only');
    const byHandle = await add('@handlechannel', 'WORLD');
    assert.deepEqual([byHandle.status], [502], 'a handle resolves, then its feed must answer before it is kept');
    assert.equal((await call(`/api/global-feed/videos/channels/${own}`, { method: 'DELETE' })).body.removed, true);
    assert.equal((await call(`/api/global-feed/videos/channels/${own}`, { method: 'DELETE' })).status, 404);
    assert.deepEqual((await call('/api/global-feed/videos/channels')).body.followed, []);
    console.log('Global Feed video channels: checked before kept, bounded, removable; search covers read videos without a key and all of YouTube with it.');
  } finally { server.close(); memory.close?.(); }
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
