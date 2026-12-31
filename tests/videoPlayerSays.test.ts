import assert from 'node:assert/strict';
import { playerSays, playerState } from '../src/features/global-feed/ui/video/playerSays';
import { largePicture, rowPicture } from '../src/features/global-feed/ui/video/videoFormat';
import { playsAlone, upNext } from '../src/features/global-feed/ui/video/GlobalFeedWatch';
import { applyVideoResource } from '../src/features/global-feed/server/video/youtubeDataApi';
import type { VideoItem } from '../src/features/global-feed/shared/videoFeed';

// The player's own messages: only the end and the reasons why a video does not play here count (invented messages).
assert.equal(playerSays(JSON.stringify({ event: 'onStateChange', info: 0 })), 'ended');
assert.equal(playerSays({ event: 'infoDelivery', info: { playerState: 0, currentTime: 61 } }), 'ended');
assert.equal(playerSays(JSON.stringify({ event: 'infoDelivery', info: { currentTime: 0 } })), null, 'the start of a video is not its end');
assert.equal(playerSays(JSON.stringify({ event: 'onStateChange', info: 1 })), null);
for (const code of [101, 150, 153]) assert.equal(playerSays(JSON.stringify({ event: 'onError', info: code })), 'refused');
assert.equal(playerSays(JSON.stringify({ event: 'onError', info: 100 })), 'gone'); assert.equal(playerSays(JSON.stringify({ event: 'onError', info: 5 })), 'fault');
for (const other of ['not json', '', null, 7, 'null', '[]']) assert.equal(playerSays(other), null);

const start = { at: 0, runs: true, heard: true };
assert.deepEqual(playerState(JSON.stringify({ event: 'infoDelivery', info: { currentTime: 42.5, playerState: 2 } }), start), { at: 42.5, runs: false, heard: true }, 'stopped by the person at 42 seconds');
assert.deepEqual(playerState({ event: 'infoDelivery', info: { muted: true, volume: 100 } }, start), { at: 0, runs: true, heard: false }, 'runs, but nobody hears it');
assert.deepEqual(playerState({ event: 'infoDelivery', info: { videoLoadedFraction: 0.2 } }, start), start); assert.equal(playerState('nonsense', start), start); assert.equal(playerState({ event: 'onReady' }, start), start);
assert.equal(largePicture('https://i.ytimg.com/vi/abcDEF12345/hqdefault.jpg'), 'https://i.ytimg.com/vi/abcDEF12345/maxresdefault.jpg'); assert.equal(rowPicture('https://i2.ytimg.com/vi/abcDEF12345/hqdefault.jpg'), 'https://i2.ytimg.com/vi/abcDEF12345/mqdefault.jpg');
assert.equal(largePicture('https://preview.redd.it/hqdefault.jpg'), 'https://preview.redd.it/hqdefault.jpg', 'another site keeps its address');

const item = (n: number, more: Partial<VideoItem> = {}) => ({ key: `video:youtube:v${n}`, platformId: `v${n}`, platform: 'youtube', title: `Report ${n}`, description: '', live: 'none', source: 'YouTube channel feed', ...more }) as VideoItem;
const page = [1, 2, 3, 4].map((n) => item(n)), ids = (list: VideoItem[]) => list.map((video) => video.platformId).join(' ');
assert.equal(ids(upNext(page, page[1].key)), 'v3 v4 v1', 'after the one that plays, then round to the start; never itself');
assert.equal(ids(upNext(page, 'another page', 2)), 'v1 v2', 'a video of another page: the first ones of this page');
assert.equal(ids(upNext(page, page[3].key)), 'v1 v2 v3'); assert.equal(ids(upNext([], undefined)), '');
assert.equal(playsAlone(item(1, { live: 'upcoming' })), false); assert.equal(playsAlone(item(1, { embeddable: false })), false); assert.equal(playsAlone(item(1)), true);

// With the operator's own key the platform says beforehand that a video plays on its own page only.
assert.equal(applyVideoResource(item(1), { status: { embeddable: false } }, '2026-12-22T00:00:00Z').embeddable, false);
assert.equal(applyVideoResource(item(1), { status: { embeddable: true } }, '2026-12-22T00:00:00Z').embeddable, undefined);
console.log('Video player: its end starts the next one, and a video that does not play here says so.');
