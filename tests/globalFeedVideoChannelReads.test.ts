import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { createChannelReads, RETRY_WAITS } from '../src/features/global-feed/server/video/channelReads';
import { registerVideoRoutes } from '../src/features/global-feed/server/video/videoRoutes';
import { parseYoutubeFeed } from '../src/features/global-feed/server/video/youtubeRss';
import { channelsFor, CURATED_CHANNELS } from '../src/features/global-feed/shared/videoFeed';

// Closed public feeds (22 Dec 2026: 25 of 34 channels answered 503 at once, and one failure emptied a channel for ten
// minutes). SYNTHETIC feeds with invented titles.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ge-video-reads-'));
const feed = (channelId: string, title: string) => `<feed><entry><yt:videoId>${channelId.slice(-6)}00001</yt:videoId><yt:channelId>${channelId}</yt:channelId><title>${title}</title>
<link rel="alternate" href="https://www.youtube.com/watch?v=${channelId.slice(-6)}00001"/><author><name>Invented Channel</name></author><published>2026-12-21T10:00:00+00:00</published>
<media:group><media:description>${'Long words. '.repeat(300)}</media:description></media:group></entry></feed>`;
try {
  const channel = CURATED_CHANNELS[0], file = path.join(dir, 'reads.json');
  let clock = Date.parse('2026-12-22T08:00:00Z'), closed = false, asked = 0;
  const read = async (one: typeof channel, observedAt: string) => { asked += 1; if (closed) throw Error('HTTP 503'); return parseYoutubeFeed(feed(one.id, `Report ${asked}`), one, observedAt); };
  const reads = createChannelReads({ read, file, now: () => clock });
  assert.equal(reads.due(channel.id), true, 'a channel never read is due');
  assert.equal((await reads.get(channel)).items[0].title, 'Report 1');
  assert.equal((await reads.get(channel)).items[0].title, 'Report 1'); assert.equal(asked, 1, 'a current channel is not asked again');
  clock += 11 * 60_000; closed = true;
  const failed = await reads.get(channel);
  assert.deepEqual([failed.state, failed.items[0].title, failed.failures], ['unavailable', 'Report 1', 1], 'a closed feed keeps its last videos');
  for (let index = 0; index < RETRY_WAITS.length + 1; index += 1) {
    const wait = RETRY_WAITS[Math.min(index, RETRY_WAITS.length - 1)];
    clock += wait - 1; assert.equal(reads.due(channel.id), false, `not asked before ${wait} ms`);
    clock += 1; assert.equal(reads.due(channel.id), true); await reads.get(channel);
  }
  closed = false; clock += 60 * 60_000;
  assert.deepEqual([(await reads.get(channel)).state, reads.peek(channel.id)!.failures], ['ok', 0], 'one good answer ends the waits');
  await Promise.all([reads.refresh(channel), reads.refresh(channel)]).then(([a, b]) => assert.equal(a, b, 'one request serves both views'));

  await reads.flush();
  const held = reads.peek(channel.id)!; reads.release(); const again = reads.peek(channel.id)!;
  assert.ok(again !== held && again.items[0].title === held.items[0].title && again.at === held.at, 'given back when the person has left, and read from the file at the next view');
  const reopened = createChannelReads({ read, file, now: () => clock });
  assert.match(reopened.peek(channel.id)!.items[0].title, /^Report /, 'the last videos are there after a restart');
  assert.ok(reopened.peek(channel.id)!.items[0].description.length <= 1500, 'the file keeps short descriptions');
  assert.equal(createChannelReads({ read, file, now: () => clock + 15 * 86_400_000 }).peek(channel.id), undefined, 'two weeks is the limit');
  fs.writeFileSync(file, '{broken'); assert.equal(createChannelReads({ read, file }).peek(channel.id), undefined, 'a damaged file starts empty');
  fs.writeFileSync(file, JSON.stringify({ version: 1, channels: [{ id: channel.id, at: clock, items: [{ title: 'no channel' }, null] }, 7] }));
  assert.equal(createChannelReads({ read, file, now: () => clock }).peek(channel.id), undefined, 'a damaged video is not shown');

  // Data API upload fallback is operational only, never written into the rebuildable Atom file.
  const apiItem = { ...held.items[0], source: 'YouTube Data API playlistItems', title: 'API_ONLY_CACHE', apiObservation: { listingAt: new Date(clock).toISOString() } };
  const apiFile = path.join(dir, 'api-cache.json');
  fs.writeFileSync(apiFile, JSON.stringify({ version: 1, channels: [{ id: channel.id, at: clock, items: [apiItem] }] }));
  const fallback = createChannelReads({ read: async () => ({ items: [apiItem], freshMs: 3600_000 }), file: apiFile, now: () => clock });
  assert.equal(fallback.peek(channel.id), undefined, 'legacy API payload is never reopened');
  await fallback.flush();
  assert.doesNotMatch(fs.readFileSync(apiFile, 'utf8'), /API_ONLY_CACHE/);
  assert.equal((await fallback.get(channel)).items[0].title, 'API_ONLY_CACHE', 'fresh upload fallback remains usable');
  await fallback.flush();
  assert.doesNotMatch(fs.readFileSync(apiFile, 'utf8'), /API_ONLY_CACHE/);
  clock += 3600_001;
  assert.equal(fallback.peek(channel.id)?.items.length, 0, 'a long-running process expires an API fallback without another provider read');
  await fallback.flush();

  // Over HTTP: the open channels are shown, the closed one is named only while it has nothing, the page is told to ask
  // again, and with the operator's key the channel's own upload list stands in for the closed feed.
  const sports = channelsFor('SPORTS'), shut = sports[0].id;
  let most = 0, now = 0;
  const serve = (key: string | undefined, name: string) => {
    const app = express(), allow: express.RequestHandler = (_req, _res, next) => next();
    app.use(express.json());
    registerVideoRoutes(app, { read: allow, mutate: allow, store: () => new IntelRuntimeStore(':memory:'), getEnv: () => key, channelsFile: path.join(dir, name + '.json'), settingsFile: path.join(dir, name + '-settings.json'),
      safeFetch: async (url) => {
        const at = new URL(url);
        if (at.hostname === 'www.googleapis.com') return { response: Response.json(at.pathname.endsWith('/playlistItems')
          ? { items: at.searchParams.get('playlistId') === 'UU' + shut.slice(2) ? [{ snippet: { title: 'From the upload list', channelId: shut, videoOwnerChannelId: shut, videoOwnerChannelTitle: sports[0].name, description: '' }, contentDetails: { videoId: 'upload00001', videoPublishedAt: '2026-12-21T09:00:00Z' } }] : [] }
          : { items: [] }) };
        now += 1; most = Math.max(most, now); await new Promise((resolve) => setTimeout(resolve, 5)); now -= 1;
        const id = at.searchParams.get('channel_id')!;
        return { response: id === shut ? new Response('', { status: 503 }) : new Response(feed(id, 'Open channel')) };
      } });
    const server = app.listen(0);
    return { server, list: () => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/global-feed/videos?category=SPORTS`).then((response) => response.json() as Promise<any>) };
  };
  const plain = serve(undefined, 'plain'), keyed = serve('test-key', 'keyed');
  try {
    const first = await plain.list();
    assert.equal(first.items.length, sports.length - 1);
    assert.deepEqual(first.channels.filter((item: any) => item.state === 'unavailable').map((item: any) => item.id), [shut]);
    assert.ok(first.askAgainMs >= 1500 && first.askAgainMs <= RETRY_WAITS[0] + 500, 'the page is told when the closed channel is asked again');
    assert.ok(most <= 3, 'at most three channels are read at a time');
    const withKey = await keyed.list();
    assert.ok(withKey.items.some((item: any) => item.title === 'From the upload list' && item.categories[0] === 'SPORTS'), 'the operator’s own key reads a closed channel');
    assert.equal(withKey.channels.some((item: any) => item.state === 'unavailable'), false);
  } finally { plain.server.close(); keyed.server.close(); }
  console.log('Video channel reads: last videos stay while a feed is closed, growing waits, kept over a restart, three at a time, upload list with a key.');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
