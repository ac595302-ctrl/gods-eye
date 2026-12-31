import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { mergeRadioFormats, radioDisplayName, radioNameWithoutFormat, radioStationFromDirectory, radioStationIsHls, radioStationTitle, RADIO_SCHEMA, type RadioStation } from '../src/features/global-feed/shared/radio';
import { hlsMasterWithout, parseHlsPlaylist, readHlsSample } from '../src/features/global-feed/server/radio/radioSample';
import { registerRadioRoutes } from '../src/features/global-feed/server/radio/radioRoutes';
import { createStationLists } from '../src/features/global-feed/server/radio/radioLists';
import { createStationLogos, declaredIcons, placeholderIcon, readPageStart, shareImage, sharedPlatform, sniffImage } from '../src/features/global-feed/server/radio/radioLogos';

// Global Feed radio (4 Dec 2026): only HTTPS, working stations with a codec the browser plays are listed (HLS since
// 12 Dec 2026);
// answers are kept ten minutes; a play asks the directory for the current address; no request runs on a mirror we
// did not choose. The directory is a stand-in here: no network.

const uuid = (n: number) => `9617a958-0601-11e8-ae97-52543be04c${String(n).padStart(2, '0')}`;
const row = (n: number, extra: Record<string, unknown> = {}) => ({
  stationuuid: uuid(n), name: `Station ${n}`, url: `https://stream${n}.example/live`, url_resolved: `https://stream${n}.example/live.mp3`,
  homepage: `https://station${n}.example`, favicon: `https://station${n}.example/icon.png`, tags: 'sports,talk', country: 'Spain',
  countrycode: 'es', language: 'catalan,spanish', codec: 'MP3', bitrate: 128, votes: 10, hls: 0, lastcheckok: 1, ...extra,
});

// 1. The parser keeps playable stations and drops the rest.
const kept = radioStationFromDirectory(row(1));
// The directory's station location is kept only when it is given and in range (0,0 is its empty value).
assert.equal(kept?.place, undefined, 'no coordinates, no place');
assert.deepEqual(radioStationFromDirectory(row(2, { geo_lat: 41.39, geo_long: 2.17 }))?.place, { lat: 41.39, lng: 2.17 });
assert.equal(radioStationFromDirectory(row(3, { geo_lat: 0, geo_long: 0 }))?.place, undefined, 'the empty value is not a place');
assert.equal(radioStationFromDirectory(row(4, { geo_lat: 95, geo_long: 2 }))?.place, undefined, 'out of range');
assert.equal(radioStationFromDirectory(row(5, { geo_lat: null, geo_long: 2 }))?.place, undefined, 'half a place is not a place');
assert.equal(kept?.schema, RADIO_SCHEMA);
assert.equal(kept?.stream, 'https://stream1.example/live.mp3', 'the resolved address is preferred');
assert.equal(kept?.countryCode, 'ES');
assert.deepEqual(kept?.tags, ['sports', 'talk']);
assert.equal(radioStationFromDirectory(row(2, { url: 'http://plain.example/live', url_resolved: 'http://plain.example/live' })), null, 'plain HTTP is not listed');
// HLS (12 Dec 2026): the browser's own HLS player reads the codecs from the playlist, so an unknown codec is allowed.
const hls = radioStationFromDirectory(row(3, { hls: 1, url_resolved: 'https://stream3.example/live/index.m3u8', codec: 'UNKNOWN', bitrate: 0 }));
assert.equal(hls?.hls, true, 'HLS is listed');
assert.equal(hls?.codec, '', 'an unknown codec is stored as unknown, not as a name');
assert.equal(hls?.video, undefined, 'no picture is claimed without a named video codec');
const tv = radioStationFromDirectory(row(3, { hls: 1, codec: 'AAC,H.264' }));
assert.equal(tv?.video, true, 'a named video codec marks a picture'); assert.equal(tv?.codec, 'AAC, H.264');
assert.equal(radioStationFromDirectory(row(3, { url_resolved: 'https://stream3.example/a.m3u8?token=1', codec: 'UNKNOWN' }))?.hls, true, 'an .m3u8 address is HLS');
assert.equal(radioStationFromDirectory(row(3, { hls: 1, codec: 'WMA' })), null, 'a named sound codec must still play');
assert.equal(radioStationFromDirectory(row(3, { codec: 'UNKNOWN' })), null, 'a direct stream must name a codec that plays');
assert.equal(radioStationFromDirectory(row(3))?.hls, undefined, 'a direct stream is not HLS');
assert.equal(radioStationIsHls({ stream: 'https://saved.example/live/master.m3u8' }), true, 'a favourite saved before the field is read by its address');
assert.equal(radioStationIsHls({ stream: 'https://saved.example/live.mp3' }), false);
// One card per station: entries that differ only by format become the best format, at the place of the first.
assert.equal(radioNameWithoutFormat('Deutschlandfunk | DLF | MP3 128k'), 'Deutschlandfunk | DLF');
assert.equal(radioNameWithoutFormat('Radio 5 - 128 kbps'), 'Radio 5');
assert.equal(radioNameWithoutFormat('BBC News HD (720P)'), 'BBC News HD');
assert.equal(radioNameWithoutFormat('Bloomberg 99.1/105.7 HD2'), 'Bloomberg 99.1/105.7 HD2', 'a frequency is part of the name');
assert.equal(radioNameWithoutFormat('MP3'), 'MP3', 'a name is never emptied');
const formats = mergeRadioFormats([
  radioStationFromDirectory(row(30, { name: 'News One | MP3 128k' }))!, radioStationFromDirectory(row(31, { name: 'Other' }))!,
  radioStationFromDirectory(row(32, { name: 'News One | AAC 192k', codec: 'AAC', bitrate: 192 }))!,
  radioStationFromDirectory(row(33, { name: 'News One | OPUS 24k', codec: 'OPUS', bitrate: 24 }))!,
  radioStationFromDirectory(row(34, { name: 'News One | AAC 192k', codec: 'AAC', bitrate: 192, countrycode: 'FR' }))!,
]);
assert.deepEqual(formats.map((station) => station.id), [uuid(32), uuid(31), uuid(34)], 'the AAC 192k entry replaces the others; another country stays apart');
assert.equal(radioStationFromDirectory(row(4, { lastcheckok: 0 })), null, 'broken stations are not listed');
assert.equal(radioStationFromDirectory(row(5, { codec: 'WMA' })), null, 'codecs the browser cannot play are not listed');
assert.equal(radioStationFromDirectory(row(6, { stationuuid: 'not-a-uuid' })), null);
assert.equal(radioStationFromDirectory(row(7, { url_resolved: '' }))?.stream, 'https://stream7.example/live', 'the listed address is the fallback');

// 2. Logo checks read the image type and size from the bytes.
const png = (side: number) => { const b = Buffer.alloc(33); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.writeUInt32BE(13, 8); b.write('IHDR', 12); b.writeUInt32BE(side, 16); b.writeUInt32BE(side, 20); return b; };
assert.deepEqual(sniffImage(png(64)), { mime: 'image/png', width: 64, height: 64 });
assert.deepEqual(sniffImage(Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 48, 0, 40, 0])), { mime: 'image/gif', width: 48, height: 40 });
assert.deepEqual(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 90, 0, 120, 3, 1, 0x22, 0])), { mime: 'image/jpeg', width: 120, height: 90 });
assert.deepEqual(sniffImage(Buffer.from([0, 0, 1, 0, 2, 0, 16, 16, 0, 0, 1, 0, 32, 0, 0, 0, 0, 0, 0, 0, 0, 0, 48, 48, 0, 0, 1, 0, 32, 0])), { mime: 'image/x-icon', width: 48, height: 48 });
assert.equal(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))?.mime, 'image/svg+xml');
assert.equal(sniffImage(Buffer.from('<html>not an image</html>')), null, 'an HTML page is not a logo');
assert.deepEqual(declaredIcons('<link rel="icon" href="/i16.png" sizes="16x16"><link rel=icon href="/i96.png" sizes="96x96"><link rel="apple-touch-icon" href="touch.png">', 'https://radio.example/home/'),
  ['https://radio.example/home/touch.png', 'https://radio.example/i96.png', 'https://radio.example/i16.png'], 'apple-touch-icon first, then icons by size');

const html = (body: string) => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });
// 2b. Accuracy: a platform's icon or placeholder is not the station's logo (owner, 4 Dec 2026: "it has to be accurate").
const sized = (width: number, height: number) => { const b = png(width); b.writeUInt32BE(height, 20); return b; };
assert.equal(shareImage('<meta content="/art/one.jpg" property="og:image">', 'https://net.example/station/one/'), 'https://net.example/art/one.jpg');
assert.ok(placeholderIcon('https://net.example/wp-includes/images/w-logo-gray-white-bg.png'));
assert.ok(sharedPlatform('https://tunein.com/radio/x') && sharedPlatform('https://www.iheart.com/live/y/') && !sharedPlatform('https://fox.com/'));
const accuracyCalls: string[] = [];
const accuracy = createStationLogos({ fetch: (async (url: string) => {
  accuracyCalls.push(url);
  const { hostname, pathname } = new URL(url);
  if (hostname === 'net.example' && pathname === '/favicon.ico') return { response: new Response(png(64)), finalUrl: 'https://net.example/wp-includes/images/w-logo-blue.png' };
  if (hostname === 'net.example' && pathname === '/station/one/') return { response: html('<link rel="icon" href="/net.png" sizes="96x96"><meta property="og:image" content="/art/one.png">'), finalUrl: url };
  if (hostname === 'net.example' && pathname === '/station/wide/') return { response: html('<link rel="icon" href="/net.png" sizes="96x96"><meta property="og:image" content="/art/wide.png">'), finalUrl: url };
  if (pathname === '/art/one.png') return { response: new Response(sized(300, 300)), finalUrl: url };
  if (pathname === '/art/wide.png') return { response: new Response(sized(1200, 630)), finalUrl: url };
  if (pathname === '/net.png') return { response: new Response(png(96)), finalUrl: url };
  if (hostname === 'cdn-profiles.tunein.com') return { response: new Response(png(120)), finalUrl: url };
  return { response: new Response('', { status: 404 }), finalUrl: url };
}) as never });
assert.equal(await accuracy.resolve({ id: 'a', favicon: 'https://tunein.com/favicon.ico', homepage: 'https://tunein.com/radio/Station-s1/' }), null, "a directory's own icon and page are not used");
assert.ok(!accuracyCalls.some((url) => url.startsWith('https://tunein.com/')), 'a platform page is not read');
const one = await accuracy.resolve({ id: 'b', favicon: 'https://net.example/favicon.ico', homepage: 'https://net.example/station/one/' });
assert.equal(one && sniffImage(one.bytes)?.width, 300, "the WordPress placeholder is refused; the station page's square share image is used");
const wide = await accuracy.resolve({ id: 'c', favicon: '', homepage: 'https://net.example/station/wide/' });
assert.equal(wide && sniffImage(wide.bytes)?.width, 96, 'a wide share image is not a logo; the site icon is next');
// A long homepage (18 Dec 2026): a page over the read limit counted as unreadable, so the icon its head declares was
// never tried, and a site that refuses /favicon.ico got no mark. The start of the page is read; the rest is dropped.
{
  const calls: string[] = [];
  const longPage = '<html><head><link rel="icon" href="https://cdn.example/company/mark.png"></head><body>' + 'x'.repeat(900_000) + '</body></html>';
  const long = createStationLogos({ fetch: (async (url: string) => {
    calls.push(url);
    if (url === 'https://long.example/') return { response: html(longPage), finalUrl: url };
    if (url === 'https://cdn.example/company/mark.png') return { response: new Response(png(48)), finalUrl: url };
    return { response: new Response('refused', { status: 403 }), finalUrl: url };
  }) as never });
  const mark = await long.resolve({ id: 'long', favicon: '', homepage: 'https://long.example/' });
  assert.equal(mark && sniffImage(mark.bytes)?.width, 48, 'the icon a long page declares is found');
  assert.deepEqual(calls, ['https://long.example/', 'https://cdn.example/company/mark.png'], 'the declared icon is tried first');
  assert.equal((await readPageStart(new Response('abcdef'), 4, 1_000)).length, 4, 'the read stops at its limit');
  assert.equal(new TextDecoder().decode(await readPageStart(new Response('abc'), 10, 1_000)), 'abc');
  // A page that stops sending: the part that arrived is used at the deadline.
  const stalled = new Response(new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new TextEncoder().encode('<link rel="icon" href="/a.png">')); } }));
  assert.equal(new TextDecoder().decode(await readPageStart(stalled, 1_000, 60)), '<link rel="icon" href="/a.png">');
}
const hosted = await accuracy.resolve({ id: 'd', favicon: 'https://cdn-profiles.tunein.com/s1/images/logoq.png', homepage: '' });
assert.equal(hosted && sniffImage(hosted.bytes)?.width, 120, "one station's image on a platform's image server is kept");

// 3. Routes with a stand-in directory and stand-in station sites.
const logoCalls: string[] = [];
/** Station 12's favicon is missing but its homepage names an apple-touch-icon; 13 has no logo anywhere; 14's is 16 px. */
const stationSite = (url: URL): Response => {
  logoCalls.push(url.toString());
  const n = Number(url.hostname.match(/^station(\d+)\./)?.[1]);
  if (url.pathname === '/icon.png') return n === 12 || n === 13 ? new Response('', { status: 404 }) : new Response(n === 14 ? png(16) : png(64));
  if (url.pathname === '/' && n === 12) return html('<head><link rel="apple-touch-icon" href="/touch.png"></head>');
  if (url.pathname === '/touch.png' && n === 12) return new Response(png(180));
  return new Response('', { status: 404 });
};
/** HLS stations: 43 has a master playlist with a sound-only rendition; 44's segments are encrypted. */
const hlsCalls: string[] = [];
const hlsSite = (url: URL): Response => {
  const text = (body: string) => new Response(body, { headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } });
  // HLS repair: hls45 names a 1080p rendition that is missing; hls46's renditions all load.
  if ((url.hostname === 'hls45.example' || url.hostname === 'hls46.example') && url.pathname === '/live/master.m3u8') return text('#EXTM3U\n#EXT-X-INDEPENDENT-SEGMENTS\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080\nhd/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\nlow/index.m3u8?token=1\n#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=90000,URI="low/iframe.m3u8"\n');
  if ((url.hostname === 'hls45.example' && url.pathname === '/live/low/index.m3u8') || (url.hostname === 'hls46.example' && /^\/live\/(hd|low)\/index\.m3u8$/.test(url.pathname))) return text('#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nseg1.ts\n');
  if (url.pathname === '/live/master.m3u8') return text('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Sound",DEFAULT=YES,URI="sound/index.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,AUDIO="a"\nhd/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=96000,AUDIO="a"\nlow/index.m3u8\n');
  if (url.pathname === '/live/sound/index.m3u8' && url.hostname === 'hls43.example') return text(`#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXT-X-MEDIA-SEQUENCE:100\n${Array.from({ length: 8 }, (_, i) => `#EXTINF:0.125,\nseg${i + 1}.ts`).join('\n')}\n`);
  if (url.pathname === '/live/sound/index.m3u8') return text('#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-KEY:METHOD=AES-128,URI="https://keys.example/k"\n#EXTINF:6,\nseg1.ts\n');
  if (/\/seg\d\.ts$/.test(url.pathname)) return new Response(new Uint8Array(20_000).fill(9), { headers: { 'Content-Type': 'video/mp2t' } });
  return new Response('', { status: 404 });
};
let clock = 1_000_000;
const calls: string[] = [];
let newsMode: 'empty' | 'down' | 'slow' = 'empty';
let finishNews: (() => void) | undefined;
let recoverCalls = 0;
let streamCancelled = 0;
const liveStream = (contentType: string) => { let open = true; return new Response(new ReadableStream<Uint8Array>({
  pull: (controller) => new Promise((resolve) => setTimeout(() => { if (open) controller.enqueue(new Uint8Array(8_000).fill(7)); resolve(); }, 20)),
  cancel: () => { open = false; streamCancelled += 1; },
}), { headers: { 'Content-Type': contentType } }); };
const fakeFetch = (async (url: string, init: RequestInit) => {
  if (new URL(url).pathname.endsWith('.mp3') && new URL(url).hostname.startsWith('stream')) return { response: liveStream('audio/mpeg'), finalUrl: url };
  if (new URL(url).hostname === 'playlist42.example') return { response: new Response('#EXTM3U\n#EXTINF:-1,Station 42\nhttps://stream1.example/live.mp3\n', { headers: { 'Content-Type': 'audio/x-mpegurl' } }), finalUrl: url };
  if (new URL(url).hostname.startsWith('hls4')) { hlsCalls.push(url); return { response: hlsSite(new URL(url)), finalUrl: url }; }
  if (new URL(url).hostname.endsWith('.example')) return { response: stationSite(new URL(url)), finalUrl: url };
  calls.push(url);
  assert.match(String((init.headers as Record<string, string>)['User-Agent']), /^GodsEye-desktop\//, 'a descriptive User-Agent is sent');
  const parsed = new URL(url);
  assert.equal(parsed.hostname, 'de1.api.radio-browser.info', 'only the chosen mirror is called');
  if (parsed.pathname.startsWith('/json/url/')) return { response: new Response(JSON.stringify({ ok: 'true', url: 'https://moved.example/live.mp3' })) };
  if (parsed.pathname === '/json/stations/byuuid') { const asked = parsed.searchParams.get('uuids');
    return { response: new Response(JSON.stringify(asked === uuid(40) ? [row(40)] : asked === uuid(42) ? [row(42, { url_resolved: 'https://playlist42.example/live' })]
      : [43, 44, 45, 46].some((n) => asked === uuid(n)) ? [row(Number(asked.slice(-2)), { hls: 1, codec: 'UNKNOWN', url_resolved: `https://hls${asked.slice(-2)}.example/live/master.m3u8` })] : [])) }; }
  assert.equal(parsed.searchParams.get('is_https'), 'true');
  assert.equal(parsed.searchParams.get('hidebroken'), 'true');
  const tag = parsed.searchParams.get('tag'), name = parsed.searchParams.get('name');
  if (tag === 'news') {
    if (newsMode === 'down') return { response: new Response('nope', { status: 503 }) };
    if (newsMode === 'slow') await new Promise<void>(resolve => { finishNews = resolve; });
    return { response: new Response('[]') };
  }
  if (tag === 'sports') return { response: new Response(JSON.stringify([row(10), row(11, { hls: 1 }), row(12), row(13), row(14)])) };
  if (tag === 'formats') return { response: new Response(JSON.stringify([row(15, { name: 'News One | MP3 128k' }), row(16, { name: 'News One | AAC 192k', codec: 'AAC', bitrate: 192 })])) };
  if (tag === 'barcelona') return { response: new Response(JSON.stringify([row(20), row(21)])) };
  // Unreadable letters: the directory's own bytes are "?" (0x3F) for 50 and 51; 52's Cyrillic name is sent as UTF-8.
  if (tag === 'lost') return { response: new Response(JSON.stringify([row(50, { name: '????? ????? (???????)', homepage: '' }), row(51, { name: '????? ????? (???????)' }), row(52, { name: 'Радіо Гомер' })])) };
  if (name === 'barcelona') return { response: new Response(JSON.stringify([row(21), row(22)])) };
  if (tag === 'down') return { response: new Response('nope', { status: 503 }) };
  return { response: new Response('[]') };
}) as never;
const app = express(); app.use(express.json());
const pass: express.RequestHandler = (_req, _res, next) => next();
const heardSamples: number[] = [];
const retainedBatches: Array<{ stations: string[]; observedAt: string }> = [];
registerRadioRoutes(app, { read: pass, mutate: pass, safeFetch: fakeFetch, now: () => clock, resolveMirrors: async () => ['de1.api.radio-browser.info'], logoWaitMs: 3_000,
  recoveryWaitMs: 5, recover: async () => { recoverCalls++; return [{ ...radioStationFromDirectory(row(10, { tags: 'news' }))!, stream: '',
    retained: { knownAt: '1970-01-01T00:10:00.000Z', directory: 'checking', recordId: 'wmobj_fixture' } }]; },
  retain: (stations, observedAt) => { retainedBatches.push({ stations: stations.map(station => station.id), observedAt }); },
  sampleMs: 300, transcribe: async (bytes) => { heardSamples.push(bytes.byteLength); return { text: '  The headlines at the top of the hour.  ' }; } });
const server = http.createServer(app); await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

try {
  const first = await (await fetch(`${origin}/api/radio/stations?tag=sports`)).json();
  assert.deepEqual(first.stations.map((station: { name: string }) => station.name), ['Station 10', 'Station 11', 'Station 12'], 'stations without a usable logo are not listed; HLS is');
  assert.equal(first.stations[1].hls, true);
  assert.equal(first.stations[0].logo, `/api/radio/logo/${uuid(10)}`, 'the logo comes from this app');
  assert.equal(first.logosPending, 0);
  assert.equal(first.cached, false);
  assert.equal(first.source, 'Radio Browser');
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(retainedBatches[0]?.observedAt, first.observedAt, 'Memory receives the directory observation time');
  assert.deepEqual(retainedBatches[0]?.stations, [uuid(10), uuid(11), uuid(12)]);
  const before = calls.length;
  const again = await (await fetch(`${origin}/api/radio/stations?tag=sports`)).json();
  assert.equal(again.cached, true); assert.equal(calls.length, before, 'a repeat within ten minutes does not call the directory');
  clock += 11 * 60_000;
  // An older list is shown at once, with its own time, and read again behind it (19 Dec 2026).
  const older = await (await fetch(`${origin}/api/radio/stations?tag=sports`)).json();
  assert.equal(older.cached, true); assert.equal(older.stations.length, 3); assert.equal(older.observedAt, again.observedAt, 'the list says when it was read');
  for (let wait = 0; wait < 50 && calls.length === before; wait += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(calls.length > before, 'a list older than ten minutes is read again');
  const renewed = await (await fetch(`${origin}/api/radio/stations?tag=sports`)).json();
  assert.equal(Date.parse(renewed.observedAt) - Date.parse(again.observedAt), 11 * 60_000, 'the next opening has the new list');
  const beforeRefresh = calls.length;
  const forceUrl = `${origin}/api/radio/stations?tag=sports&refresh=1`;
  const refreshed = await (await fetch(forceUrl)).json();
  assert.equal(refreshed.cached, false, 'an explicit refresh reaches the directory');
  assert.ok(calls.length > beforeRefresh);
  const afterRefresh = calls.length;
  const limited = await (await fetch(forceUrl)).json();
  assert.equal(limited.cached, true, 'repeated refresh clicks respect the per-query cooldown');
  assert.equal(calls.length, afterRefresh);

  const empty = await (await fetch(`${origin}/api/radio/stations?tag=news`)).json();
  assert.deepEqual(empty.stations, [], 'a completed empty directory answer wins over saved records');
  assert.equal(recoverCalls, 0);
  newsMode = 'down'; clock += 11_000;
  const fallback = await (await fetch(`${origin}/api/radio/stations?tag=news&refresh=1`)).json();
  assert.equal(fallback.directoryState, 'unavailable');
  assert.equal(fallback.stations[0].retained.knownAt, '1970-01-01T00:10:00.000Z');
  assert.equal(fallback.stations[0].retained.directory, 'unavailable');
  assert.equal(fallback.stations[0].stream, '', 'a saved record does not invent a stream');
  assert.equal((await fetch(`${origin}${fallback.stations[0].logo}`)).status, 200, 'saved listing uses a previously checked logo');
  const beforeFiltered = recoverCalls;
  assert.equal((await fetch(`${origin}/api/radio/stations?tag=news&country=ES`)).status, 502);
  assert.equal(recoverCalls, beforeFiltered, 'a country filter never falls back to the default list');
  newsMode = 'slow'; clock += 11_000;
  const checking = await (await fetch(`${origin}/api/radio/stations?tag=news&refresh=1`)).json();
  assert.equal(checking.directoryState, 'checking', 'a slow directory does not block saved stations');
  const recoveryCount = recoverCalls;
  const waiting = fetch(`${origin}/api/radio/stations?tag=news`);
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(recoverCalls, recoveryCount, 'a quick follow-up joins the directory instead of reading Memory again');
  finishNews!();
  const afterChecking = await (await waiting).json();
  assert.deepEqual(afterChecking.stations, [], 'the completed empty result replaces the temporary saved list');

  // One card per station: format entries of one station become one.
  const merged = await (await fetch(`${origin}/api/radio/stations?tag=formats`)).json();
  assert.deepEqual(merged.stations.map((station: { id: string }) => station.id), [uuid(16)], 'the AAC 192k entry is kept');

  // Free text searches tags and names, merged without repeats.
  const text = await (await fetch(`${origin}/api/radio/stations?q=barcelona`)).json();
  assert.deepEqual(text.stations.map((station: { name: string }) => station.name), ['Station 20', 'Station 21', 'Station 22']);

  // Unreadable names (15 Dec 2026): letters the directory lost cannot be shown; letters it sent arrive whole.
  const lost = await (await fetch(`${origin}/api/radio/stations?tag=lost`)).json();
  assert.deepEqual(lost.stations.map((station: { id: string }) => station.id), [uuid(51), uuid(52)], 'a station with no readable letter and no website is left out');
  assert.equal(lost.stations[1].name, 'Радіо Гомер', 'a UTF-8 name from the directory is decoded whole, so "?" in a name is the directory\'s own text');
  assert.equal(radioDisplayName(lost.stations[0]).title, 'station51.example', 'the listed unreadable station is shown by its website host');

  assert.equal((await fetch(`${origin}/api/radio/stations?country=ESP`)).status, 400, 'a country is a two-letter code');
  const down = await fetch(`${origin}/api/radio/stations?tag=down`);
  assert.equal(down.status, 502); assert.match((await down.json()).error, /did not answer/);

  // Play returns the directory's current HTTPS address; a malformed id is refused without a directory call.
  // Logos are served from the kept copy; one check per station (a repeat list does not fetch them again).
  const logo = await fetch(`${origin}/api/radio/logo/${uuid(12)}`);
  assert.equal(logo.status, 200); assert.equal(logo.headers.get('content-type'), 'image/png'); assert.equal(logo.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(sniffImage(new Uint8Array(await logo.arrayBuffer()))?.width, 180, "the homepage's apple-touch-icon");
  assert.equal(logoCalls.filter((url) => url === 'https://station10.example/icon.png').length, 1, 'each logo is fetched once');
  assert.equal((await fetch(`${origin}/api/radio/logo/${uuid(13)}`)).status, 404);
  // A favourite from an earlier session is looked up by its id once, then served.
  assert.equal((await fetch(`${origin}/api/radio/logo/${uuid(40)}`)).status, 200);
  assert.equal((await fetch(`${origin}/api/radio/logo/not-a-station`)).status, 400);

  const play = await (await fetch(`${origin}/api/radio/play/${uuid(10)}`, { method: 'POST' })).json();
  assert.equal(play.url, 'https://moved.example/live.mp3');
  const count = calls.length;
  assert.equal((await fetch(`${origin}/api/radio/play/..%2Fjson`, { method: 'POST' })).status, 400);
  assert.equal(calls.length, count);

  // Transcribe: the station is looked up by id, a bounded sample of its own stream is read and the stream is closed;
  // the text comes back trimmed and nothing else is kept. Malformed ids, unknown stations and playlists are refused.
  const heard = await fetch(`${origin}/api/radio/transcribe/${uuid(40)}`, { method: 'POST' });
  assert.equal(heard.status, 200);
  const transcript = await heard.json();
  assert.equal(transcript.text, 'The headlines at the top of the hour.');
  assert.equal(transcript.provider, 'Speech model on this computer');
  assert.equal(heardSamples.length, 1);
  assert.ok(heardSamples[0] >= 16_000 && heardSamples[0] <= 1_500_000, `a bounded sample (${heardSamples[0]} bytes)`);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(streamCancelled, 1, 'the live stream is closed after the sample');
  const directoryCalls = calls.length;
  assert.equal((await fetch(`${origin}/api/radio/transcribe/..%2Fjson`, { method: 'POST' })).status, 400);
  assert.equal(calls.length, directoryCalls, 'a malformed id calls nothing');
  assert.equal((await fetch(`${origin}/api/radio/transcribe/${uuid(41)}`, { method: 'POST' })).status, 404);
  const playlist = await fetch(`${origin}/api/radio/transcribe/${uuid(42)}`, { method: 'POST' });
  assert.equal(playlist.status, 422); assert.match((await playlist.json()).error, /playlist, not sound/);
  assert.equal(heardSamples.length, 1, 'a plain playlist is never transcribed');

  // HLS (12 Dec 2026): the master playlist leads to its sound-only rendition; the newest segments that add up to the
  // sample length are read (0.375 s here for a 0.3 s sample), one after another, and handed over as one sample.
  const hlsHeard = await fetch(`${origin}/api/radio/transcribe/${uuid(43)}`, { method: 'POST' });
  assert.equal(hlsHeard.status, 200, JSON.stringify(await hlsHeard.clone().json()));
  assert.equal((await hlsHeard.json()).text, 'The headlines at the top of the hour.');
  assert.deepEqual(hlsCalls.map((url) => new URL(url).pathname), ['/live/master.m3u8', '/live/sound/index.m3u8', '/live/sound/seg6.ts', '/live/sound/seg7.ts', '/live/sound/seg8.ts']);
  assert.equal(heardSamples[1], 60_000, 'three segments of 20,000 bytes');
  const encrypted = await fetch(`${origin}/api/radio/transcribe/${uuid(44)}`, { method: 'POST' });
  assert.equal(encrypted.status, 422); assert.match((await encrypted.json()).error, /encrypted/);
  assert.ok(!hlsCalls.some((url) => url.includes('keys.example') || url.startsWith('https://hls44.example/live/sound/seg')), 'an encrypted stream is not read');
  assert.equal(heardSamples.length, 2);

  // HLS repair (12 Dec 2026): a missing rendition is left out of this app's copy of the master playlist; every address
  // in the copy is absolute; the copy is served as a playlist, kept for repeats, and refused once it expires.
  const repair = async (n: number) => (await fetch(`${origin}/api/radio/repair/${uuid(n)}`, { method: 'POST' })).json();
  const fixed = await repair(45);
  assert.deepEqual(fixed, { url: `/api/radio/hls/${uuid(45)}.m3u8`, kept: 1, left: 1 });
  const copy = await fetch(`${origin}${fixed.url}`);
  assert.match(String(copy.headers.get('content-type')), /application\/vnd\.apple\.mpegurl/);
  assert.equal(await copy.text(), '#EXTM3U\n#EXT-X-INDEPENDENT-SEGMENTS\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\nhttps://hls45.example/live/low/index.m3u8?token=1\n#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=90000,URI="https://hls45.example/live/low/iframe.m3u8"\n');
  const asked = hlsCalls.length;
  assert.deepEqual(await repair(45), { url: fixed.url }, 'a repeat uses the kept copy');
  assert.equal(hlsCalls.length, asked, 'a repeat reads nothing from the station');
  assert.deepEqual(await repair(46), { url: '' }, 'nothing to leave out');
  assert.deepEqual(await repair(43), { url: '' }, 'no rendition loads');
  assert.deepEqual(await repair(40), { url: '' }, 'not an HLS station');
  assert.ok(!hlsCalls.some((url) => url.startsWith('https://stream')), 'a station that is not HLS is not read');
  assert.equal((await fetch(`${origin}/api/radio/hls/${uuid(46)}.m3u8`)).status, 404);
  assert.equal((await fetch(`${origin}/api/radio/repair/not-a-station`, { method: 'POST' })).status, 400);
  clock += 31 * 60_000;
  assert.equal((await fetch(`${origin}${fixed.url}`)).status, 404, 'an expired copy is not served');
} finally {
  server.close();
}
// Logos kept on disk (12 Dec 2026): the next launch answers without a request, memory keeps only the index, a missing
// file is checked again, and a file the index does not name is removed.
{
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  // Station lists between launches: the newest twelve, damaged rows left out, nothing older than seven days.
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-radio-lists-')), 'lists.json');
  let at = 1_000_000_000_000; const now = () => at;
  const station = (id: number) => ({ schema: RADIO_SCHEMA, id: uuid(id), name: `Station ${id}`, stream: `https://radio.example/${id}`, homepage: '', favicon: '', tags: ['news'], country: 'Spain', countryCode: 'ES', language: 'spanish', codec: 'MP3', bitrate: 128, votes: 1 }) as RadioStation;
  const lists = createStationLists({ now, file });
  for (let index = 0; index < 14; index += 1) { at += 1_000; lists.set(`list ${index}`, [station(index)]); }
  assert.equal(lists.get('list 0')!.fresh, true); assert.equal(fs.existsSync(file), false, 'writes wait and join');
  lists.flush();
  const reopened = createStationLists({ now, file });
  assert.equal(reopened.get('list 1'), undefined, 'only the twelve newest are written');
  assert.equal(reopened.get('list 13')!.stations[0].name, 'Station 13');
  at += 11 * 60_000; assert.equal(reopened.get('list 13')!.fresh, false, 'an older list is still given, marked old');
  at += 7 * 24 * 60 * 60_000; assert.equal(reopened.get('list 13'), undefined, 'a list older than seven days is not given');
  fs.writeFileSync(file, JSON.stringify({ version: 1, lists: [{ key: 'mixed', at, stations: [{ id: 3 }, { ...station(2), stream: 'http://plain.example' }, station(1)] }, { key: 'future', at: at + 1, stations: [station(1)] }] }));
  const mixed = createStationLists({ now, file });
  assert.deepEqual(mixed.get('mixed')!.stations.map((item) => item.id), [uuid(1)]); assert.equal(mixed.get('future'), undefined);
  fs.writeFileSync(file, 'not json'); assert.equal(createStationLists({ now, file }).get('mixed'), undefined);
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
}

{
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-radio-logos-')), 'radio-logos');
  const id = '00000000-0000-4000-8000-0000000000aa', none = '00000000-0000-4000-8000-0000000000bb';
  let requests = 0;
  const fetchLogo = (async (url: string) => { requests += 1; return { response: url.includes('has-logo') ? new Response(png(64)) : new Response('', { status: 404 }), finalUrl: url }; }) as never;
  try {
    const first = createStationLogos({ fetch: fetchLogo, folder });
    assert.equal((await first.check({ id, favicon: 'https://has-logo.example/logo.png', homepage: '' }))?.size, 33);
    assert.equal(await first.check({ id: none, favicon: 'https://none.example/x.png', homepage: '' }), null);
    first.flush();
    assert.equal(fs.readFileSync(path.join(folder, id)).length, 33, 'the logo is one file named by its station');
    fs.writeFileSync(path.join(folder, 'leftover.tmp'), 'x');
    const before = requests;
    const second = createStationLogos({ fetch: fetchLogo, folder });
    assert.deepEqual(second.peek(id), { mime: 'image/png', size: 33 }, 'the next launch knows the logo');
    assert.equal(second.peek(none), null, 'and that a station has none');
    assert.equal(sniffImage((await second.read(id))!.bytes)?.width, 64);
    assert.equal(requests, before, 'without asking the station again');
    assert.equal(fs.existsSync(path.join(folder, 'leftover.tmp')), false, 'a file the index does not name is removed');
    fs.rmSync(path.join(folder, id));
    assert.equal(await second.read(id), null, 'a missing file reads as no logo');
    assert.equal(second.peek(id), undefined, 'and the station is checked again');
    assert.equal((await second.resolve({ id, favicon: 'https://has-logo.example/logo.png', homepage: '' }))?.bytes.length, 33);
    fs.writeFileSync(path.join(folder, 'index.json'), '{ damaged');
    assert.equal(createStationLogos({ fetch: fetchLogo, folder }).peek(id), undefined, 'a damaged index starts empty');
  } finally { fs.rmSync(path.dirname(folder), { recursive: true, force: true }); }
}
// 3b. HLS playlists: addresses resolve against the playlist's address; only HTTPS is kept; the lowest rendition is a fallback.
{
  const master = parseHlsPlaylist('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nhttps://cdn.example/a/hi.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=64000\n../b/lo.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1\nhttp://plain.example/x.m3u8\n', 'https://cdn.example/live/master.m3u8');
  assert.deepEqual(master.kind === 'master' && master.variants, [{ uri: 'https://cdn.example/a/hi.m3u8', bandwidth: 800000 }, { uri: 'https://cdn.example/b/lo.m3u8', bandwidth: 64000 }]);
  const media = parseHlsPlaylist('#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:4.0,\nhttp://plain.example/1.m4s\n#EXTINF:4.0,\n2.m4s?t=1\n', 'https://cdn.example/live/sound.m3u8');
  assert.deepEqual(media.kind === 'media' && { init: media.init, segments: media.segments }, { init: 'https://cdn.example/live/init.mp4', segments: [{ uri: 'https://cdn.example/live/2.m4s?t=1', seconds: 4 }] });
  assert.throws(() => parseHlsPlaylist('<html></html>', 'https://cdn.example/'), /did not send a playlist/);
  // A copy without some renditions: relative and attribute addresses become absolute; plain HTTP lines are left out.
  assert.equal(hlsMasterWithout('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="snd/a.m3u8"\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="b",URI="http://plain.example/b.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=9\nhi.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1\nlo.m3u8\n', 'https://cdn.example/live/master.m3u8', (uri) => uri.endsWith('lo.m3u8')),
    '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="https://cdn.example/live/snd/a.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1\nhttps://cdn.example/live/lo.m3u8\n');
}
// 3c. A transcription sample passes over a rendition that does not load (the sound rendition here) to the next one.
{
  const read: string[] = [];
  const texts: Record<string, string> = {
    'https://cdn.example/m.m3u8': '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",DEFAULT=YES,URI="snd.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=900\nhi.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=100\nlo.m3u8\n',
    'https://cdn.example/lo.m3u8': '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nx1.ts\n',
  };
  const sample = await readHlsSample({ url: 'https://cdn.example/m.m3u8', sampleSeconds: 2, maxBytes: 100,
    readText: async (url) => { read.push(url); if (!texts[url]) throw Error('missing'); return { text: texts[url], url }; },
    readBytes: async (url) => { read.push(url); return new Uint8Array(10); } });
  assert.equal(sample.bytes.byteLength, 10);
  assert.deepEqual(read, ['https://cdn.example/m.m3u8', 'https://cdn.example/snd.m3u8', 'https://cdn.example/lo.m3u8', 'https://cdn.example/x1.ts']);
}
console.log('radio: playable-station filter, logo checks and serving, answer cache, tag+name search, play address, bounded transcription sample and refusals, HLS stations and samples, one card per station pass');

// 4. A card shows the station's own name; a keyword tail stays in the full name (tooltip, accessible name).
{
  const { radioStationTitle } = await import('../src/features/global-feed/shared/radio');
  assert.equal(radioStationTitle('IBIZA CHILLOUT LOUNGE - Ambient, Deep House, Balearic, Smooth Jazz'), 'IBIZA CHILLOUT LOUNGE');
  assert.equal(radioStationTitle('0R - PIANO JAZZ LOUNGE || Jazz, Piano, Lounge, Smooth'), '0R - PIANO JAZZ LOUNGE');
  assert.equal(radioStationTitle('#CLUB CHARTS -> TOP 100 || IMMER AKTUELL || DJ CHARTS || HOUSE, EDM'), '#CLUB CHARTS -> TOP 100');
  assert.equal(radioStationTitle('SOFT JAZZ: Sax, piano, guitarra y más'), 'SOFT JAZZ');
  assert.equal(radioStationTitle('Radio Centrale - Montorio al Vomano'), 'Radio Centrale - Montorio al Vomano', 'a place after the name is kept');
  assert.equal(radioStationTitle('KEXP: The greatest radio station in the world'), 'KEXP: The greatest radio station in the world');
  assert.equal(radioStationFromDirectory(row(8, { name: 'N'.repeat(300) }))?.name.length, 300, 'a long directory name is kept whole');
}

// 5. Unreadable letters (15 Dec 2026). Radio Browser stores some names with non-Latin letters replaced by "?" (a live
// record read on 15 Dec: "????? ????? (???????)", homepage https://homer.in.ua/, all 0x3F bytes). No card shows them.
{
  const station = (name: string, homepage = '') => ({ name, homepage });
  assert.deepEqual(radioDisplayName(station('????? ????? (???????)', 'https://homer.in.ua/')),
    { title: 'homer.in.ua', fullName: 'homer.in.ua (station website)', basis: 'website', note: 'Website · name unreadable in the directory' },
    'no readable letter: the station is shown by its own website host, labelled as such');
  assert.equal(radioDisplayName(station('????? ?????', 'https://www.Example-Radio.ua/live')).title, 'example-radio.ua', 'www. and case do not change the host');
  assert.equal(radioDisplayName(station('\uFFFD\uFFFD\uFFFD \uFFFD\uFFFD')).basis, 'none', 'replacement characters and no website: nothing true to show');
  assert.equal(radioDisplayName(station('?????', 'ftp://files.example/')).basis, 'none', 'only a web address is a website');
  const part = radioDisplayName(station('POPFM ??????????', 'https://popfm.example/'));
  assert.equal(part.title, 'POPFM'); assert.equal(part.basis, 'name-part'); assert.equal(part.note, 'Name partly unreadable in the directory');
  assert.equal(radioDisplayName(station('Russian Bards (??????? ?????)')).title, 'Russian Bards', 'emptied brackets go');
  assert.equal(radioDisplayName(station('????? ?????? - Prayer Radio')).title, 'Prayer Radio', 'a separator left at the start goes');
  assert.equal(radioDisplayName(station('Radio ????? ? ?????? FM')).title, 'Radio FM', 'a lone "?" between lost words is lost too');
  assert.equal(radioDisplayName(station('Abc ?? Def')).title, 'Abc Def');
  // A readable name is unchanged, a single "?" included.
  assert.deepEqual(radioDisplayName(station("Who's Next?")), { title: "Who's Next?", fullName: "Who's Next?", basis: 'name' });
  assert.equal(radioDisplayName(station('IBIZA CHILLOUT LOUNGE - Ambient, Deep House, Balearic, Smooth Jazz')).title, radioStationTitle('IBIZA CHILLOUT LOUNGE - Ambient, Deep House, Balearic, Smooth Jazz'));
  for (const name of ['????? ????? (???????)', 'POPFM ??????????', 'Russian Bards (??????? ?????)', '????? ?????? - Prayer Radio', '\uFFFD\uFFFD']) {
    const shown = radioDisplayName(station(name, 'https://radio.example/'));
    assert.doesNotMatch(`${shown.title} ${shown.fullName}`, /\?\?|\uFFFD/, `no lost letters are shown for ${name}`);
  }
  // Two stations whose names lost every letter are not one station: they merge only with the same website.
  const lostRow = (n: number, homepage: string) => radioStationFromDirectory(row(n, { name: '????? ?????', homepage, countrycode: 'UA' }))!;
  assert.deepEqual(mergeRadioFormats([lostRow(60, 'https://one.example/'), lostRow(61, 'https://two.example/')]).map((item) => item.id), [uuid(60), uuid(61)]);
  assert.deepEqual(mergeRadioFormats([lostRow(62, 'https://one.example/'), lostRow(63, 'https://one.example/')]).map((item) => item.id), [uuid(62)]);
}
console.log('radio: unreadable directory names are shown by their readable part or website, never as question marks; pass');

// One language under several names is said once, and two are enough (22 Dec 2026).
{
  const { radioPlace } = await import('../src/features/global-feed/ui/radio/radioFacts');
  const at = (language: string) => radioPlace({ countryCode: 'ES', country: 'Spain', language } as Parameters<typeof radioPlace>[0]);
  assert.equal(at('castellano. español,español internacional,spanish'), 'Spain · Spanish');
  assert.equal(at('akan,english,french'), 'Spain · Akan, English'); assert.equal(at(''), 'Spain');
}
