import assert from 'node:assert/strict';
import { publisherDate } from '../src/features/global-feed/server/ingestion/sources/publisherClock';
import { normalizeRssItem, type UnifiedNewsSource } from '../src/features/global-feed/server/ingestion/unifiedNewsService';

// The dates publishers write (22 Dec 2026), in the formats seen: with a zone, without one, and local time called UTC.
for (const zone of ['America/New_York', 'Asia/Tokyo']) {
  process.env.TZ = zone;
  assert.equal(publisherDate('Tue, 22 Dec 2026 08:00:15 -0500'), '2026-12-22T13:00:15.000Z');
  assert.equal(publisherDate('Mon, 21 Dec 2026 23:58:49 EST'), '2026-12-22T04:58:49.000Z');
  assert.equal(publisherDate('2026-12-20T09:00:00+02:00'), '2026-12-20T07:00:00.000Z');
  assert.equal(publisherDate('2026-12-22 12:49:00'), '2026-12-22T12:49:00.000Z', 'no zone: the same on every computer');
  assert.equal(publisherDate('Tue, 22 Dec 2026 12:49:00'), '2026-12-22T12:49:00.000Z');
  assert.equal(publisherDate('2026-12-22 12:49:00', { zone: 'Asia/Colombo' }), '2026-12-22T07:19:00.000Z');
  assert.equal(publisherDate('2026-07-01T09:00:00', { zone: 'Europe/London' }), '2026-07-01T08:00:00.000Z', 'summer time');
  assert.equal(publisherDate('2026-12-22', { zone: 'Asia/Colombo' }), '2026-12-22T00:00:00.000Z', 'a day stays that day');
  assert.equal(publisherDate('Tue, 22 Dec 2026 15:12:52 +0000', { zone: 'Asia/Manila', labelledUtc: true }), '2026-12-22T07:12:52.000Z');
  assert.equal(publisherDate('Tue, 22 Dec 2026 15:12:52 +0800', { zone: 'Asia/Manila', labelledUtc: true }), '2026-12-22T07:12:52.000Z', 'a correct offset is believed');
  assert.equal(publisherDate('03-12-2026 08:05', { zone: 'Africa/Brazzaville', dayFirst: true }), '2026-12-03T07:05:00.000Z', 'the day comes first');
  assert.equal(publisherDate('yesterday'), ''); assert.equal(publisherDate(undefined), '', 'nothing is never today');
}
const source: UnifiedNewsSource = { id: 'invented-station', name: 'Invented Station', url: 'https://station.example/', topics: ['WORLD'], paths: { not: ['/20', '/npr'] } };
const read = (path: string, from = source) => normalizeRssItem(from, 'Station', { title: 'A dated report', link: 'https://station.example' + path, pubDate: '2026-12-21T10:00:00Z' }, 0);
assert.ok(read('/local-news/2026-12-21/bridge')); assert.equal(read('/2026-12-21/network-story'), null); assert.equal(read('/npr-news/2026-12-21/network-story'), null);
const undated = (link: string) => normalizeRssItem({ ...source, paths: undefined }, 'Station', { title: 'A report without a date', link }, 0);
assert.equal(undated('https://station.example/world/2026/12/2/report')?.pubDate, '2026-12-02', 'the day in the publisher’s own address');
assert.equal(undated('https://station.example/world/report')?.pubDate || '', '', 'no day anywhere: undated');
const city = { ...source, paths: { only: ['/windsor/'] } };
assert.ok(read('/windsor/article/one', city)); assert.equal(read('/toronto/article/two', city), null, 'another city’s report is not this source’s');
console.log('Publisher clock and own paths: dates read the same everywhere, local time put right, network stories left out.');
