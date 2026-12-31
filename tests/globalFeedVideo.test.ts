import assert from 'node:assert/strict';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { channelsFor, chaptersIn, hashtagsIn, CURATED_CHANNELS } from '../src/features/global-feed/shared/videoFeed';
import { parseYoutubeFeed } from '../src/features/global-feed/server/video/youtubeRss';
import { retainVideos, retainYoutubeLink, videoDescription } from '../src/features/global-feed/server/video/videoMemory';
import { rankVideosForYou } from '../src/features/global-feed/ui/video/videoRanking';
import { applyVideoResource, createQuotaLedger, DAILY_UNIT_BUDGET, enrichVideos, readComments, YoutubeApiError } from '../src/features/global-feed/server/video/youtubeDataApi';

// Global Feed video, batch 1 (24 Nov 2026). SYNTHETIC feed modelled on YouTube's public channel Atom feed.
const channel = CURATED_CHANNELS.find((item) => item.name === 'Sky News')!;
const xml = `<feed><entry><id>yt:video:abcDEF12345</id><yt:videoId>abcDEF12345</yt:videoId><yt:channelId>${channel.id}</yt:channelId>
<title>Markets &amp; politics: the day&#39;s news</title><link rel="alternate" href="https://www.youtube.com/watch?v=abcDEF12345"/><author><name>Sky News</name></author>
<published>2026-11-23T23:02:52+00:00</published><updated>2026-11-24T06:37:43+00:00</updated>
<media:group><media:thumbnail url="https://i2.ytimg.com/vi/abcDEF12345/hqdefault.jpg" width="480" height="360"/>
<media:description>Live from London. #BreakingNews #Markets #breakingnews</media:description>
<media:community><media:starRating count="18" average="5.00" min="1" max="5"/><media:statistics views="1422"/></media:community></media:group></entry>
<entry><yt:videoId>bad id!</yt:videoId><published>2026-11-23T00:00:00+00:00</published></entry></feed>`;
const items = parseYoutubeFeed(xml, channel, '2026-11-24T07:00:00.000Z');
assert.equal(items.length, 1, 'an entry without a valid video ID is skipped');
const [video] = items;
const [short] = parseYoutubeFeed(xml.replace('watch?v=abcDEF12345', 'shorts/abcDEF12345'), channel, '2026-11-24T07:00:00.000Z');
assert.equal(short.url, 'https://www.youtube.com/shorts/abcDEF12345');
assert.equal(short.key, video.key, 'the publisher Shorts link keeps the same canonical video identity');
assert.deepEqual([video.key, video.title, video.hashtags, video.stats?.views, video.stats?.likes, video.live, video.categories],
  ['video:youtube:abcDEF12345', "Markets & politics: the day's news", ['BreakingNews', 'Markets'], 1422, 18, 'unknown', ['WORLD']]);
assert.deepEqual(hashtagsIn('#a #ok #OK'), ['ok'], 'two characters minimum, case-insensitive duplicates dropped');
assert.ok(channelsFor('CYBERSECURITY').every((item) => item.categories.includes('CYBERSECURITY')) && channelsFor('ALL').length === CURATED_CHANNELS.length);

// Memory: one source per new set (and at most one a day), one record per video revised in place, one per channel.
const memory = new IntelRuntimeStore(':memory:');
const first = retainVideos(memory, items, 'WORLD');
const objectId = first.ids.get(video.key)!;
assert.ok(first.sourceId && objectId);
const record = memory.getWorldMemoryObject(objectId)!;
assert.deepEqual([record.subtype, record.metadata.platform, record.metadata.url, (record.metadata.stats as any).views], ['video', 'youtube', 'https://www.youtube.com/watch?v=abcDEF12345', 1422]);
const again = retainVideos(memory, items, 'WORLD');
assert.equal(again.ids.get(video.key), objectId, 'the same video keeps one record');
assert.equal(again.sourceId, first.sourceId, 'the same set on the same day adds no source');

// Batch 3: YouTube Data API (SYNTHETIC responses shaped like videos.list and commentThreads.list; no network).
assert.deepEqual(chaptersIn('Intro\n0:00 Opening\n1:30 - Markets\n12:05 Politics\n1:02:03 Close'), [{ at: 0, title: 'Opening' }, { at: 90, title: 'Markets' }, { at: 725, title: 'Politics' }, { at: 3723, title: 'Close' }]);
assert.deepEqual(chaptersIn('1:00 a\n2:00 b\n3:00 c'), [], 'chapters start at 0:00, as YouTube requires');
assert.deepEqual(chaptersIn('0:00 a\n2:00 b'), [], 'at least three chapters');
const resource = { id: 'abcDEF12345', snippet: { liveBroadcastContent: 'live', description: 'Live from London. #BreakingNews\n0:00 Start\n5:00 Markets\n9:00 Weather' },
  statistics: { viewCount: '5000', likeCount: '120', commentCount: '33' }, contentDetails: { duration: 'P0D' }, liveStreamingDetails: { actualStartTime: '2026-11-24T06:00:00Z', concurrentViewers: '812' } };
const live = applyVideoResource(video, resource, '2026-11-24T07:10:00.000Z');
assert.deepEqual([live.live, live.stats?.views, live.stats?.likes, live.stats?.comments, live.liveDetails?.concurrentViewers, live.liveDetails?.actualStart, live.duration, live.chapters?.length],
  ['live', 5000, 120, 33, 812, '2026-11-24T06:00:00.000Z', undefined, 3], 'P0D is a live stream with no duration yet');
assert.equal(applyVideoResource(video, { snippet: { liveBroadcastContent: 'none' }, liveStreamingDetails: { actualEndTime: '2026-11-24T08:00:00Z' }, statistics: {} }, 'x').live, 'ended');
assert.equal(applyVideoResource(video, { snippet: { liveBroadcastContent: 'none' }, statistics: { viewCount: 'n/a' } }, 'x').stats?.views, undefined, 'unreadable counts stay missing');
const calls: Array<{ url: string; key?: string }> = [];
const fakeFetch = (responses: Array<{ status: number; body: unknown }>) => async (url: string, init: RequestInit) => {
  calls.push({ url, key: (init.headers as Record<string, string>)['X-Goog-Api-Key'] });
  const next = responses.shift()!;
  return { response: new Response(JSON.stringify(next.body), { status: next.status, headers: { 'Content-Type': 'application/json' } }) };
};
const quota = createQuotaLedger(() => Date.parse('2026-11-24T12:00:00Z'));
const enriched = await enrichVideos([video], 'test-key', { safeFetch: fakeFetch([{ status: 200, body: { items: [resource] } }]), quota });
assert.equal(enriched[0].live, 'live');
assert.ok(!calls[0].url.includes('test-key') && calls[0].key === 'test-key', 'the key travels in the header, never the URL');
assert.equal(quota.status().used, 1);
const thread = (id: string, text: string, likes: number) => ({ id, snippet: { totalReplyCount: 2, topLevelComment: { snippet: { authorDisplayName: '@viewer', authorChannelUrl: 'http://www.youtube.com/@viewer', textDisplay: text, likeCount: likes, publishedAt: '2026-11-24T06:30:00Z' } } } });
const comments = await readComments('abcDEF12345', 'test-key', { safeFetch: fakeFetch([{ status: 200, body: { items: [thread('c1', 'Clear report.', 9), thread('c2', '', 1)] } }]), quota });
assert.deepEqual(comments.items.map((comment) => [comment.id, comment.author, comment.likes, comment.replies]), [['c1', '@viewer', 9, 2]], 'empty comments are dropped');
const disabled = await readComments('abcDEF12345', 'test-key', { safeFetch: fakeFetch([{ status: 403, body: { error: { errors: [{ reason: 'commentsDisabled' }] } } }]), quota });
assert.equal(disabled.disabled, true);
for (const [status, reason, problem] of [[400, 'keyInvalid', 'key_invalid'], [403, 'accessNotConfigured', 'api_disabled'], [403, 'quotaExceeded', 'quota_exceeded'], [500, 'backendError', 'unavailable']] as const) {
  await assert.rejects(enrichVideos([video], 'k', { safeFetch: fakeFetch([{ status, body: { error: { errors: [{ reason }] } } }]), quota }), (error: unknown) => error instanceof YoutubeApiError && error.problem === problem);
}
const spent = createQuotaLedger(() => 0);
for (let index = 0; index < DAILY_UNIT_BUDGET; index += 1) spent.spend(1);
assert.throws(() => spent.spend(1), (error: unknown) => error instanceof YoutubeApiError && error.problem === 'budget_reached');
// The units spent today survive a restart (a new ledger over the same store), and a new Pacific day starts at zero.
let stored: { day: string; used: number } | null = null;
const store = { read: () => stored, write: (value: { day: string; used: number }) => { stored = { ...value }; } };
let clock = Date.parse('2026-11-24T20:00:00Z');
const before = createQuotaLedger(() => clock, () => 10, store);
for (let index = 0; index < 7; index += 1) before.spend(1);
const afterRestart = createQuotaLedger(() => clock, () => 10, store);
assert.equal(afterRestart.status().used, 7, 'a restart keeps the units already spent today');
afterRestart.spend(3);
assert.throws(() => afterRestart.spend(1), (error: unknown) => error instanceof YoutubeApiError && error.problem === 'budget_reached');
clock = Date.parse('2026-11-25T09:00:00Z'); // 01:00 Pacific, the next day
assert.equal(createQuotaLedger(() => clock, () => 10, store).status().used, 0, 'the next Pacific day starts at zero');
assert.equal(createQuotaLedger(() => clock, () => 10, { read: () => { throw new Error('unreadable'); }, write: () => {} }).status().used, 0, 'an unreadable store starts at zero');
// The preview says what the API added. The durable record keeps the independent Atom listing.
const withComments = { ...live, comments };
assert.match(videoDescription(withComments), /Live stream since 2026-11-24T06:00:00.000Z, 812 watching/);
assert.match(videoDescription(withComments), /Publisher's chapters: 0:00 Start; 5:00 Markets; 9:00 Weather/);
assert.match(videoDescription(withComments), /Viewer comments \(public sample of 1.*opinions, not verified\): @viewer: Clear report\./);
const revised = retainVideos(memory, [withComments], 'comments');
assert.equal(revised.ids.size, 0, 'direct writer rejects API-enriched input, including comments');
assert.equal(revised.sourceId, null, 'API comments create no durable packet');
const current = memory.getWorldMemoryObject(objectId)!;
assert.equal(current.metadata.comments, undefined);
assert.equal(current.metadata.live, 'unknown');
assert.equal((current.metadata.stats as any).views, 1422, 'original RSS counts are preserved');
assert.equal(retainYoutubeLink(memory, video.platformId).ids.get(video.key), objectId, 'a link save reuses the existing independent listing');
const linkId = 'LinkOnly123', linkKey = `video:youtube:${linkId}`;
const link = retainYoutubeLink(memory, linkId);
const saved = memory.getWorldMemoryObject(link.ids.get(linkKey)!)!;
assert.equal(saved.metadata.url, `https://www.youtube.com/watch?v=${linkId}`);
assert.equal(saved.metadata.videoRetention, 'link');
assert.equal(saved.metadata.stats, undefined);
assert.equal(saved.metadata.channel, undefined);
assert.equal(saved.metadata.publishedAt, undefined);
assert.equal(saved.description, '');
assert.equal(retainYoutubeLink(memory, linkId).ids.get(linkKey), saved.id, 'same link keeps one canonical identity');
const newOriginal = parseYoutubeFeed(xml.replaceAll('abcDEF12345', linkId), channel, '2026-11-24T07:00:00.000Z');
assert.equal(retainVideos(memory, newOriginal, 'WORLD').ids.get(linkKey), saved.id, 'a later independently acquired RSS listing enriches the saved link in place');
const upgraded = memory.getWorldMemoryObject(saved.id)!;
assert.equal(upgraded.metadata.videoRetention, 'rss');
assert.match(upgraded.description, /Live from London/);
assert.equal(retainYoutubeLink(memory, linkId).ids.get(linkKey), saved.id);
assert.equal(memory.getWorldMemoryObject(saved.id)!.displayLabel, upgraded.displayLabel, 'a repeated manual link save does not downgrade the RSS record');

// For You ranking, worked by hand (batch 6): keyword 3 each, topic 2, on air 2.5, freshness up to 2 (falls 1 per 12 h).
const now = Date.parse('2026-11-24T12:00:00Z');
const base = (key: string, title: string, categories: string[], hoursOld: number, live: 'live' | 'none' = 'none') => ({ ...video, key, title, description: '', hashtags: [], categories: categories as any, live, publishedAt: new Date(now - hoursOld * 3_600_000).toISOString() });
const ranked = rankVideosForYou([base('a', 'Weather update', ['SPORTS'], 1), base('b', 'Ransomware hits a port operator', ['CYBERSECURITY'], 24), base('c', 'Markets live', ['FINANCE'], 30, 'live'), base('d', 'Ransomware and the port strike', ['WORLD'], 2)],
  { topics: ['CYBERSECURITY'], keywords: ['ransomware', 'port'] }, now);
// d: 6 + 0 + 0 + 1.83 = 7.83; b: 6 + 2 + 0 + 0 = 8; c: 0 + 0 + 2.5 + 0 = 2.5; a: 0 + 0 + 0 + 1.92 = 1.92.
assert.deepEqual(ranked.map((entry) => entry.item.key), ['b', 'd', 'c', 'a']);
assert.deepEqual(ranked.map((entry) => entry.why), ['Mentions ransomware, port', 'Mentions ransomware, port', 'On air now', 'Recent']);
assert.equal(rankVideosForYou([base('r', 'Sports report', ['SPORTS'], 1)], { topics: [], keywords: ['port'] }, now)[0].why, 'Recent', 'a keyword matches at a word start only');
console.log('Global Feed video: public channel feeds parsed with hashtags and counts; YouTube Data API live state, counts, chapters, comments, errors and daily budget; retained original listings with their channels; API previews remain separate and selected links retain stable IDs.');

// A line of nothing but hashtags is left out of the description: the tags stand above it already (22 Dec 2026).
const { withoutTagLines } = await import('../src/features/global-feed/ui/video/VideoParts');
assert.equal(withoutTagLines('Crews reopen the pier.\n\n#harbour #pier #news\n\nRead more: https://harbourledger.example/pier'), 'Crews reopen the pier.\n\n\nRead more: https://harbourledger.example/pier');
assert.equal(withoutTagLines('The #harbour is open.\n1. A step'), 'The #harbour is open.\n1. A step', 'a tag inside a sentence stays');
