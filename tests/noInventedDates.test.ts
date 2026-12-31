import assert from 'node:assert/strict';
import { videoFromCard } from '../src/features/global-feed/ui/retainedMediaCards';
import { ago, videoByline } from '../src/features/global-feed/ui/video/videoFormat';
import { rankVideosForYou } from '../src/features/global-feed/ui/video/videoRanking';

// A record without a date shows no age and is not dated today (22 Dec 2026). Before, a kept video without a date read "just now".
const card = { id: 'v1', title: 'A kept video', url: 'https://example.com/v1', source: 'Example', meta: { key: 'k1', platform: 'youtube', platformId: 'p1', stats: { views: 1200 } } };
const video = videoFromCard(card)!;
assert.equal(video.publishedAt, '');
assert.equal(videoByline(video), '1.2K views');
assert.equal(ago(''), ''); assert.equal(ago('not a date'), '');
const now = Date.parse('2026-12-22T12:00:00Z');
assert.equal(ago('2026-12-22T09:00:00Z', now), '3 h ago');
const dated = videoFromCard({ ...card, id: 'v2', publishedAt: '2026-12-22T11:00:00Z', meta: { ...card.meta, key: 'k2' } })!;
const ranked = rankVideosForYou([video, dated], { topics: [], keywords: [] }, now);
assert.deepEqual(ranked.map((entry: any) => entry.item.key), ['k2', 'k1'], 'a video without a date is not the newest');
console.log('no invented dates: ok');
