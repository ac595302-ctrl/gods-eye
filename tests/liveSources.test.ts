import assert from 'node:assert/strict';
import { createLiveSources, liveMatch, liveTools, rankLive, type LiveRow } from '../src/platform/live-sources/server/liveSources';
import { LIVE_SOURCE_REMINDER, readLive } from '../src/features/ask-ai/server/research/liveResearch';
import { agentToolCalls, agentTools } from '../src/features/ask-ai/server/agentSessions/agentTools';
import { ENGINE_TOOLS } from '../src/features/ask-ai/server/research/engineTools';
import { connectedXLiveSource, blueskyLiveSource, newsLiveSource, xLiveSource, youtubeLiveSource } from '../src/features/global-feed/server/live/feedLiveSources';
import { mapLiveSources, planesFrom, type MapLiveDeps } from '../src/features/world-map/server/live/mapLiveSources';
import { createXReading } from '../src/features/global-feed/server/social/xReading';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';

const signal = () => new AbortController().signal;
// One slow, one failing, one closed and one good source: each says its own state, and none holds the others back.
{
  let clock = 1_000, reads = 0;
  const live = createLiveSources(() => clock);
  live.register({ id: 'good', kind: 'search', label: 'Good', covers: 'all', read: async ({ limit }) => { reads++; return { rows: Array.from({ length: limit }, (_, index): LiveRow => ({ id: `g${index}`, title: `Row ${index}`, text: 'Cuba', url: `https://example.org/${index}`, date: '2026-12-26T00:00:00Z' })) }; } });
  live.register({ id: 'bad', kind: 'search', label: 'Bad', covers: 'nothing', read: async () => { throw Error('It broke.'); } });
  live.register({ id: 'shut', kind: 'search', label: 'Shut', covers: 'nothing', missing: () => 'Turn it on.', read: async () => { throw Error('must not be read'); } });
  live.register({ id: 'here', kind: 'map', label: 'Here', covers: 'points', read: async () => ({ rows: [] }) });
  const first = await live.search({ query: 'Cuba strike', limit: 2 }, signal());
  assert.deepEqual(first.map(row => [row.source, row.state, row.rows.length]), [['good', 'read', 2], ['bad', 'failed', 0], ['shut', 'not_connected', 0]]);
  assert.equal(first[1].note, 'It broke.'); assert.equal(first[2].note, 'Turn it on.');
  await live.search({ query: 'Cuba strike', limit: 2 }, signal()); assert.equal(reads, 1, 'the same question in 45 s is one read');
  clock += 46_000; await live.search({ query: 'Cuba strike', limit: 2 }, signal()); assert.equal(reads, 2);
  assert.deepEqual((await live.search({ query: 'Cuba', sources: ['bad'] }, signal())).map(row => row.source), ['bad']);
  assert.equal((await live.map({ lat: 23, lng: -82 }, signal()))[0].state, 'nothing');
  const tools = liveTools(live);
  assert.deepEqual(tools.map(tool => tool.name), ['live_search', 'live_map']); assert.match(tools[0].description, /shut \(nothing; not connected now\)/);
  for (const tool of tools) assert.ok(ENGINE_TOOLS.has(tool.name), `${tool.name} is known to the engines`);
  // A cited read: one citation for each row, and an honest end when the turn is full.
  const cited: string[] = [], read = await readLive('live_search', { query: 'Cuba', sources: ['good'], limit: 3 }, signal(), source => cited.length < 2 ? (cited.push(source.id), `C${cited.length}`) : null, live);
  assert.equal(read.count, 2); assert.match(JSON.stringify(read.result), /no room for more source text/); assert.match(read.summary, /Good 3/);
  const map = await readLive('live_map', { lat: 23.1, lng: -82.4, place: 'Havana' }, signal(), (source, body, coverage) => { assert.equal(coverage, 'live_map_layer'); assert.match(body, /Here within 300 km of Havana/); return 'C9'; }, live);
  assert.match(JSON.stringify(map.result), /"citationId":"C9"/, 'a layer that holds nothing is evidence that it was read');
  await assert.rejects(readLive('live_map', { lat: 123, lng: 0 }, signal(), () => 'C1', live));
  // The same tools in an agent chat.
  assert.ok(agentTools({ live }).some(tool => tool.name === 'live_search'));
  const seen: string[] = [], call = agentToolCalls({ live }, 'turn', signal(), events => { for (const event of events) if (event.type === 'item' && event.item.kind === 'tool') seen.push(event.item.state); });
  assert.match(JSON.stringify(await call('live_search', { query: 'Cuba', sources: ['good'] })), /example\.org/); assert.deepEqual(seen, ['running', 'completed']);
  live.clear();
}
assert.match(LIVE_SOURCE_REMINDER, /Never write that nothing is reported/);
assert.equal(liveMatch('Cuban airspace closed', ['cuba', 'airspace']), 1); assert.equal(liveMatch('Weather in Peru', ['cuba']), 0);
assert.deepEqual(rankLive(['Cuba strikes begin', 'Old Cuba car', 'Nothing here'], 'Cuba strikes', text => ({ text }), 5), ['Cuba strikes begin', 'Old Cuba car']);

// Shared reads have independent listeners, generation-bound delivery and truthful acquisition times.
{
  let now = Date.parse('2026-12-10T17:18:19Z'), calls = 0, stopped = 0, enabled = true;
  const live = createLiveSources(() => now);
  const release: Array<() => void> = [];
  live.register({id:'weather',kind:'map',label:'Weather',covers:'observations',
    missing: () => enabled ? null : 'Off',
    read: async (_, request) => {
      calls++; request.addEventListener('abort', () => { stopped++; });
      await new Promise<void>(resolve => release.push(resolve));
      return {rows:[{id:'1',title:'Local observation'}]};
    }});
  const a = new AbortController(), b = new AbortController(), point = {lat:23.101,lng:-82.4,radiusKm:100};
  const first = live.map(point,a.signal), other = live.map(point,b.signal);
  a.abort(); await assert.rejects(first);
  assert.equal(stopped,0); assert.equal(calls,1);
  release.shift()!();
  const answered = await other;
  now += 20000;
  const hit = await live.map(point,signal());
  assert.equal(hit[0].readAt,'2026-12-10T17:18:19.000Z'); assert.equal(hit[0].readAt,answered[0].readAt);
  enabled = false;
  const revoked = (await live.map(point,signal()))[0];
  assert.equal(revoked.state,'not_connected'); assert.deepEqual(revoked.rows,[]);
  enabled = true;
  const abandoned = new AbortController(), held = live.map({...point,radiusKm:80},abandoned.signal);
  abandoned.abort(); await assert.rejects(held); assert.equal(stopped,1);
  release.shift()!();
  const receipts: string[] = [];
  for (const query of [point,{...point,lat:23.102},{...point,radiusKm:70}]) {
    const task=readLive('live_map',query,signal(),source=>{receipts.push(source.id);return 'C1';},live);
    release.shift()?.(); await task;
  }
  assert.equal(new Set(receipts).size,3,'nearby locations or different radii do not share one receipt');
}
{
  let account: string | null = 'mailbox-a', calls = 0;
  const live = createLiveSources(), resolve: Array<() => void> = [];
  const input = {query:'current posts'};
  live.register(connectedXLiveSource({
    missing:()=>account ? null : 'Not connected', accessKey:()=>account,
    search:async () => { calls++; const initial=account!; await new Promise<void>(done=>resolve.push(done)); return [{id:'42',text:initial}]; },
  }));
  const first = live.search(input,signal()), duplicate = live.search(input,signal());
  assert.equal(calls,1,'same-boundary concurrent read shares the provider');
  account = 'mailbox-b';
  const next = live.search(input,signal()); assert.equal(calls,2);
  resolve.splice(0).forEach(done=>done());
  for(const old of [first,duplicate]) assert.equal((await old)[0].state,'not_connected');
  assert.equal((await next)[0].rows[0].text,'mailbox-b');
  const cover: string[] = [];
  const cited = readLive('live_search', input, signal(), (source, _, coverage) => { cover.push(coverage); assert.equal(source.id, 'live:x_search:42'); return 'C1'; }, live, true);
  assert.equal(calls,3,'protected results expire at completion');resolve.shift()!();await cited;
  assert.deepEqual(cover,['live_connected_post']);
  const denied = await readLive('live_search', { query: 'current posts', sources: ['x_search'] }, signal(), () => { throw Error('must not cite'); }, live);
  assert.equal(calls, 3, 'an unbound agent or external-scope tool never dispatches connected X');
  assert.match(JSON.stringify(denied.result), /not_connected/);
  let slow: () => void = ()=>{};
  live.register({id:'other',kind:'search',label:'Other',covers:'test',read:async()=>{await new Promise<void>(done=>{slow=done;});return {rows:[]};}});
  const grouped = live.search(input,signal());
  resolve.shift()!(); await new Promise(done=>setImmediate(done)); account=null;slow();
  const result = await grouped;
  assert.deepEqual(result[0].rows,[], 'revoked while a slower sibling was finishing');
  assert.equal(result[0].state,'not_connected');assert.equal(result[1].state,'nothing');
}
// X: off by default; then the quick, official and named accounts are read, and the answer says it is not all of X.
{
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ge-live-x-')), asked = new Set<string>();
  const status = (id: string, who: string, text: string) => ({ type: 'status', id, url: `https://x.com/${who}/status/${id}`, text, created_timestamp: 1_798_000_000 + Number(id), likes: 5, reposts: 1, replies: 0, quotes: 0, author: { id: who, screen_name: who, name: who, avatar_url: 'https://example.org/a.jpg' } });
  const x = createXReading({ file: path.join(folder, 'x.json'), now: () => 1_798_100_000_000, waitMs: 0, fetchJson: async url => { const who = /profile\/([^/]+)\//.exec(url)![1]; asked.add(who); if (who === 'BNONews') return { results: [status('11', who, 'BREAKING: Cuba closes its airspace')] }; if (who === 'Havana_Desk') return { results: [status('12', who, 'Two loud bangs near the port')] }; throw Error('down'); } });
  const source = xLiveSource(x); assert.match(source.missing!()!, /one press/);
  x.turn(true); assert.equal(source.missing!(), null);
  const read = await source.read({ query: 'Cuba airspace', accounts: ['Havana_Desk'], limit: 5, now: Date.now() }, signal());
  assert.ok(asked.has('Southcom') && asked.has('BNONews') && asked.has('Havana_Desk'));
  assert.deepEqual(read.rows.map(row => row.author), ['@BNONews', '@Havana_Desk'], 'a named account shows its last posts also when they use other words');
  assert.equal(read.rows[0].facts!.account, 'quick account, often without a source'); assert.match(read.note!, /2 of \d+ accounts could be read.*not a search of all of X/);
  fs.rmSync(folder, { recursive: true, force: true });
}
// Bluesky: a public search without an account, on both orders; one that fails does not lose the other.
{
  const view = (id: string, text: string, likes: number) => ({ uri: `at://did:plc:abc/app.bsky.feed.post/${id}`, cid: 'c', author: { did: 'did:plc:abc', handle: 'someone.bsky.social', displayName: 'Someone' }, record: { text, createdAt: new Date().toISOString() }, likeCount: likes, repostCount: 0, replyCount: 0 });
  const urls: string[] = [], source = blueskyLiveSource({ fetchJson: async url => { urls.push(url); if (url.includes('sort=top')) throw Error('busy'); return { posts: [view('one', 'Explosion in Havana', 3)] }; } });
  const read = await source.read({ query: 'Havana', accounts: [], limit: 6, now: Date.now() }, signal());
  assert.equal(read.rows.length, 1); assert.match(read.rows[0].url!, /bsky\.app\/profile\/someone/); assert.ok(urls.every(url => url.startsWith('https://api.bsky.app/')));
  await assert.rejects(blueskyLiveSource({ fetchJson: async () => { throw Error('down'); } }).read({ query: 'x', accounts: [], limit: 6, now: 0 }, signal()));
}
{
  const video = { key: 'video:youtube:a', platform: 'youtube', platformId: 'a', url: 'https://www.youtube.com/watch?v=a', title: 'Cuba live', description: 'Now', hashtags: [], channel: { id: 'c', name: 'Channel', url: '' }, publishedAt: '2026-12-26T00:00:00Z', live: 'unknown', source: 'YouTube channel feed' } as any;
  const own = youtubeLiveSource({ connected: () => false, search: async () => { throw Error('no key'); }, collected: async () => [video, { ...video, key: 'b', title: 'Cooking', description: '' }] });
  const read = await own.read({ query: 'Cuba', accounts: [], limit: 5, now: 0 }, signal()); assert.deepEqual(read.rows.map(row => row.title), ['Cuba live']); assert.match(read.note!, /YouTube key/);
  const preview = { ...video, platformId: 'videoApi123', key: 'video:youtube:videoApi123', url: 'https://www.youtube.com/watch?v=videoApi123', title: 'API-only title', description: 'API-only text', source: 'YouTube Data API search', apiObservation: { listingAt: new Date().toISOString() } };
  const api = await youtubeLiveSource({ connected: () => true, search: async () => [preview], collected: async () => [] }).read({ query: 'Cuba', accounts: [], limit: 5, now: 0 }, signal());
  assert.equal(api.rows[0].url, 'https://www.youtube.com/watch?v=videoApi123');
  assert.doesNotMatch(JSON.stringify(api.rows[0]), /API-only title|API-only text/);
  assert.equal((await newsLiveSource(async () => [{ id: '1', title: 'Report', url: 'https://example.org/r', link: '', pubDate: '2026-12-26', source: 'Paper', contentSnippet: 'x', image: '' } as any]).read({ query: 'q', accounts: [], limit: 3, now: 0 }, signal())).rows[0].author, 'Paper');
}
// The map layers: distance, type counts, emergencies, and what is missing.
{
  const plane = (hex: string, lat: number, lon: number, extra: object = {}) => ({ hex, flight: 'RCH1 ', r: '60-1', t: 'K35R', desc: 'BOEING KC-135 Stratotanker', lat, lon, alt_baro: 28_000, gs: 410.4, track: 90, seen_pos: 2, squawk: '1200', emergency: 'none', ...extra });
  const answers: Record<string, unknown> = { mil: { now: 1_798_000_000_000, ac: [plane('ae1', 24, -82), plane('ae2', 50, 8), { hex: 'ae3' }] }, point: { now: 1_798_000_000_000, ac: [plane('a1', 23.2, -82, { dbFlags: 1 }), plane('a2', 23, -82.5, { squawk: '7700', emergency: 'general', t: 'A320' })] },
    quakes: { features: [{ id: 'q', properties: { mag: 4.1, title: 'M 4.1 - Cuba', time: 1_798_000_000_000, url: 'https://earthquake.usgs.gov/q' }, geometry: { coordinates: [-82, 23, 10] } }] }, events: { events: [] } };
  const deps: MapLiveDeps = { feed: async url => ({ state: 'fresh', nextReadAt: 0, answer: { status: 200, contentType: 'application/json', fetchedAt: Date.now(), body: JSON.stringify(url.endsWith('/mil') ? answers.mil : url.includes('/point/') ? answers.point : url.includes('usgs') ? answers.quakes : answers.events) } }),
    json: async url => url.includes('tfr.faa.gov') ? [{ notam_id: '6/5102', type: 'SECURITY', facility: 'ZMA', state: 'FL', description: 'Key West, FL', creation_date: '12/25/2026' }] : { current: { time: '2026-12-26T09:00', temperature_2m: 24.1 } },
    text: async () => 'latitude,longitude,acq_date,acq_time,confidence,frp\n23.1,-82.3,2026-12-26,615,h,55.2\n23.0,-82.3,2026-12-26,615,n,80\n', points: async () => null, firesKey: () => null,
    outages: async () => ({ events: [{ id: 'o', source: 'ioda', countries: ['CU'], start: '2026-12-25T00:00:00Z', end: null, cause: 'Power' }], sources: [{ id: 'ioda', name: 'IODA', state: 'ready', count: 1, url: '' }], anchors: { CU: { lat: 22, lng: -80 } }, retrievedAt: '', note: '' }) as any };
  const live = createLiveSources(); for (const source of mapLiveSources(deps)) live.register(source);
  const read = new Map((await live.map({ lat: 23.1, lng: -82.4, radiusKm: 400 }, signal())).map(row => [row.source, row]));
  assert.equal(read.get('military_aircraft')!.rows.length, 1); assert.match(read.get('military_aircraft')!.note!, /1 of 2 military aircraft.*1 × K35R/); assert.equal(read.get('military_aircraft')!.rows[0].facts!.altitudeFt, 28_000);
  assert.match(read.get('aircraft')!.rows[0].title, /KC-135/); assert.equal(read.get('aircraft')!.rows[0].facts!.emergency, 'general', 'an emergency comes first'); assert.match(read.get('aircraft')!.note!, /2 aircraft.*1 of them military, 1 with an emergency/);
  assert.equal(read.get('earthquakes')!.rows[0].facts!.magnitude, 4.1); assert.equal(read.get('natural_events')!.state, 'nothing'); assert.equal(read.get('outages')!.rows[0].facts!.ongoing, true);
  assert.equal(read.get('ships')!.state, 'not_connected'); assert.match(read.get('ships')!.note!, /no source for ship positions/); assert.equal(read.get('fires')!.state, 'not_connected'); assert.equal(read.get('conflict_history')!.state, 'failed');
  assert.equal(read.get('airspace')!.rows[0].facts!.state, 'FL'); assert.equal(read.get('weather')!.rows[0].facts!.temperatureC, 24.1);
  const fires = await mapLiveSources({ ...deps, firesKey: () => 'k' }).find(source => source.id === 'fires')!.read({ lat: 23.1, lng: -82.4, radiusKm: 400, limit: 5, now: 0 }, signal());
  assert.deepEqual(fires.rows.map(row => [row.facts!.powerMw, row.date]), [[80, '2026-12-26T06:15:00Z'], [55.2, '2026-12-26T06:15:00Z']]);
  assert.throws(() => planesFrom({ message: 'limit' }), /without a list/);
}
console.log('live sources: ok');
