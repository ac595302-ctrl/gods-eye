import assert from 'node:assert/strict';
import { TWEETFEED_LIMIT, parseFeodo, parseTweetFeed, readCyberIndicators } from '../src/features/world-map/server/cyberIndicators';

// Public threat indicators (24 Nov 2026). SYNTHETIC rows in each source's published shape; no network.
const feodo = parseFeodo([
  { ip_address: '198.51.100.7', port: 443, status: 'online', hostname: null, as_number: 64500, as_name: 'EXAMPLE-NET', country: 'US', first_seen: '2026-11-20 13:56:31', last_online: '2026-11-24', malware: 'QakBot' },
  { ip_address: 'not-an-ip', port: 1, country: 'US' },
  { ip_address: '203.0.113.9', port: 8080, country: 'xx', first_seen: '2026-11-21 00:00:00', malware: 'Emotet' },
]);
assert.deepEqual(feodo, [
  { id: 'feodo:198.51.100.7:443', source: 'feodo', type: 'ip', value: '198.51.100.7:443', labels: ['QakBot'], firstSeen: '2026-11-20T13:56:31.000Z', lastSeen: '2026-11-24T00:00:00.000Z', country: 'US', network: 'AS64500 EXAMPLE-NET', status: 'online' },
  { id: 'feodo:203.0.113.9:8080', source: 'feodo', type: 'ip', value: '203.0.113.9:8080', labels: ['Emotet'], firstSeen: '2026-11-21T00:00:00.000Z' },
], 'an invalid address is dropped; an unknown country stays unknown');
assert.throws(() => parseFeodo({ error: 'x' }), /unexpected list/);

const now = Date.parse('2026-11-24T19:00:00Z');
const csv = [
  '2026-11-24 18:19:45,Researcher1,domain,bad.example,#phishing #kit,https://x.com/Researcher1/status/1',
  '2026-11-24 10:00:00,Researcher2,ip,192.0.2.4,#Cobaltstrike,https://x.com/Researcher2/status/2',
  '2026-11-01 10:00:00,Old,ip,192.0.2.5,#old,https://x.com/Old/status/3',
  '2026-11-24 09:00:00,Odd,email,a@b.example,#spam,https://x.com/Odd/status/4',
  '2026-11-24 08:00:00,Linker,url,"https://bad.example/a,b",#malware,https://evil.example/not-a-post',
].join('\n');
const posts = parseTweetFeed(csv, now);
assert.deepEqual(posts.map((row) => [row.type, row.value, row.reporter, row.reference || null]), [
  ['domain', 'bad.example', '@Researcher1', 'https://x.com/Researcher1/status/1'],
  ['ip', '192.0.2.4', '@Researcher2', 'https://x.com/Researcher2/status/2'],
  ['url', 'https://bad.example/a,b', '@Linker', null],
], 'last seven days, known types only, quoted fields kept whole, links only to x.com posts');
assert.deepEqual(posts[0].labels, ['#phishing', '#kit']);

// One failing source is reported and the other still answers; nothing is filled in.
const snapshot = await readCyberIndicators(async (url) => { if (url.includes('feodo')) throw Error('HTTP 503'); return csv; }, now);
assert.equal(snapshot.sources.find((source) => source.id === 'feodo')?.error, 'HTTP 503');
assert.equal(snapshot.sources.find((source) => source.id === 'tweetfeed')?.count, 3);
assert.equal(snapshot.indicators.length, 3);
assert.equal(snapshot.sources.find((source) => source.id === 'tweetfeed')?.limited, undefined, 'a list under the limit is its whole count');

// A list longer than the reader keeps: the newest are kept and the count is marked as a cap, not the week's total.
const full = Array.from({ length: TWEETFEED_LIMIT + 2 }, (_, index) => `2026-11-24 ${String(Math.floor(index / 3600) % 24).padStart(2, '0')}:${String(Math.floor(index / 60) % 60).padStart(2, '0')}:${String(index % 60).padStart(2, '0')},R${index},ip,192.0.2.${index % 250},#c2,https://x.com/R/status/${index}`).join('\n');
const capped = await readCyberIndicators(async (url) => (url.includes('feodo') ? '[]' : full), now);
assert.deepEqual(capped.sources.find((source) => source.id === 'tweetfeed'), { id: 'tweetfeed', name: 'TweetFeed: indicators researchers posted on X', licence: 'CC0 (public domain)', url: 'https://raw.githubusercontent.com/0xDanielLopez/TweetFeed/master/month.csv', count: TWEETFEED_LIMIT, limited: true });
assert.equal(capped.indicators[0].reporter, `@R${TWEETFEED_LIMIT + 1}`, 'newest first');
// Country anchors: population-weighted centre of the country's cities (two US cities: 10 and 30 people).
import { countryAnchors } from '../src/features/world-map/server/cyberIndicators';
assert.deepEqual(countryAnchors([[1, [], 40, -100, 'US', 'A', 10], [2, [], 30, -80, 'US', 'B', 30], [3, [], 51.5, 0, 'GB', 'C', 0]]),
  { US: { lat: 32.5, lng: -85 }, GB: { lat: 51.5, lng: 0 } });
assert.deepEqual(snapshot.anchors, {}, 'no anchor is guessed without the gazetteer');
console.log('Cyber indicators: Feodo C2 servers with country, TweetFeed researcher reports with post links, each source failing on its own.');
