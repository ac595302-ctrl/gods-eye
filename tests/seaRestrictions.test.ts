import assert from 'node:assert/strict';
import { test } from 'node:test';
import { explicitMaritimeRings, readSeaRestrictions } from '../src/features/world-map/server/activity/seaRestrictions';
import { noticeData } from '../src/features/world-map/contracts/restrictions';
import type { FeedRead, ProxiedFeedCache } from '../src/features/world-map/server/proxiedFeedCache';

const now = Date.parse('2026-12-28T18:00:00Z');
const signal = new AbortController().signal;
const corners = '20-00N 060-00W, 20-00N 059-00W, 21-00N 059-00W, 21-00N 060-00W.';
const polygon = [-60,20,-59,20,-59,21,-60,21,-60,20];
function feature(ref: string, text: string, source = 'NGA navigational warnings') {
  return { type: 'Feature', geometry: { type:'MultiPoint', coordinates: [[1, 2], [3, 4]] }, properties: {
    ref, title: 'Test waters', text, issued: '2026-12-20T15:00:00Z', source,
    sourceUrl: 'https://example.gov/warnings', url: `/warnings/test#${encodeURIComponent(ref)}`,
  } };
}
function body(...features: ReturnType<typeof feature>[]) { return JSON.stringify({ type:'FeatureCollection', features }); }
function answer(raw: string, state: 'fresh' | 'stale' = 'fresh', fetchedAt = now): FeedRead {
  return { state, answer: { body: raw, contentType:'application/json', status:200, fetchedAt }, nextReadAt: fetchedAt + 30 * 60_000 };
}
function failure(): FeedRead { return { state:'upstream_error', answer: { body:'', contentType:'text/html', status:503, fetchedAt:now } }; }
function cache(nga: FeedRead, mirror: FeedRead): Pick<ProxiedFeedCache, 'read'> {
  return { read: async url => url.includes('navtex.online') ? mirror : nga };
}

test('only explicit corner sequences form an outline; independent rings stay separate', () => {
  assert.deepEqual(explicitMaritimeRings(`AREA BOUND BY ${corners}`), [polygon]);
  const two = explicitMaritimeRings(`AREAS BOUND BY:\nA. ${corners}\nB. 35-30.0S 030-00E, 35-30.0S 031-00E, 36-00S 031-00E.`);
  assert.deepEqual(two, [polygon, [30,-35.5,31,-35.5,31,-36,30,-35.5]]);
  assert.equal(explicitMaritimeRings(`ALONG TRACKLINE JOINING ${corners}`), undefined);
  assert.equal(explicitMaritimeRings('AREA WITHIN 10 NM OF 20-00N 060-00W.'), undefined);
  assert.equal(explicitMaritimeRings('AREA BOUND BY 20-00N 060-00W, 20-00N 059-00W, 21-00N 059-00W, 95-00N 060-00W.'), undefined);
  assert.equal(explicitMaritimeRings('AREA BOUND BY 20-00N 179-00W, 20-00N 179-00E, 21-00N 179-00E.'), undefined);
});

test('in-force mirror keeps explicit restrictions, scoped warning outlines and exact originals during NGA outage', async () => {
  const raw = body(
    feature('NAVAREA IV 101/26', `ANCHORING PROHIBITED FOR ALL VESSELS UNTIL FURTHER NOTICE IN AREA BOUND BY ${corners}`),
    feature('NAVAREA IV 102/26', `HAZARDOUS OPERATIONS DAILY 0700Z TO 0900Z IN AREA BOUND BY ${corners}`),
    feature('NAVAREA IV 103/26', 'NAVIGATION PROHIBITED IN AREA WITHIN 500 METRES OF 21-00N 059-00W.'),
    feature('NAVAREA IV 104/26', `NO FISHING IN AREA BOUND BY ${corners} IS ADVISED.`),
    feature('NAVAREA IV 105/26', `MILITARY FIRING IN AREA BOUND BY ${corners} CANCEL THIS MSG 271000Z DEC 26.`),
    feature('NAVAREA IV 106/26', `NAVIGATION PROHIBITED IN AREA BOUND BY ${corners}`),
    feature('NAVAREA IV 107/26', 'CANCEL NAVAREA IV 106/26.'),
    feature('NAVAREA IV 108/26', 'LIGHT BUOY IS UNLIT. 21-00N 059-00W.'),
    feature('NAVAREA IV 109/26', `NAVIGATION IS PROHIBITED WITHIN 500 METRES OF 21-00N 059-00W. SURVEY OPERATIONS IN AREA BOUND BY ${corners}`),
  );
  const result = await readSeaRestrictions(cache(failure(), answer(raw)), signal, now);
  const byId = new Map(result.rows.map(row => [row.id, row]));
  assert.equal(byId.get('msi:NAVAREA-IV-101/26')?.kind, 'sea-restriction');
  assert.deepEqual(byId.get('msi:NAVAREA-IV-101/26')?.rings, [polygon]);
  assert.match(byId.get('msi:NAVAREA-IV-101/26')?.scope || '', /ANCHORING PROHIBITED FOR ALL VESSELS/);
  assert.equal(byId.get('msi:NAVAREA-IV-102/26')?.kind, 'sea-warning');
  assert.equal(byId.get('msi:NAVAREA-IV-102/26')?.starts, undefined);
  assert.equal(byId.get('msi:NAVAREA-IV-103/26')?.rings, undefined);
  assert.equal(byId.get('msi:NAVAREA-IV-104/26')?.kind, 'sea-warning');
  assert.equal(byId.get('msi:NAVAREA-IV-109/26')?.rings, undefined);
  for (const nr of ['105','106','107','108']) assert.equal(byId.has(`msi:NAVAREA-IV-${nr}/26`), false);
  assert.equal(result.rows.some(row => row.kind === 'blockade'), false);
  assert.equal(noticeData(false).safeParse({ rows: result.rows, stale: result.stale }).success, true);
  assert.equal(result.readAt, '2026-12-28T18:00:00.000Z');
  assert.equal(result.stale, false);
  assert.match(result.coverage, /NGA direct feed unavailable/);
  assert.deepEqual(JSON.parse(result.originalBody), [{ url:'https://navtex.online/api/v1/official-warnings.geojson', fetchedAt: result.readAt, body:raw }]);
});

test('fresh direct list supersedes withdrawn NGA mirror entries and preserves other authorities', async () => {
  const direct = JSON.stringify({ 'broadcast-warn': [
    { navArea:'4', msgYear:2026, msgNumber:101, text: `NAVAREA IV 101/26.\nTEST WATERS.\nENTRY IS PROHIBITED IN AREA BOUND BY ${corners}\nCANCEL THIS MSG 301000Z DEC 26.`, issueDate:'200900Z DEC 2026', status:'A' },
  ] });
  const mirror = body(feature('NAVAREA IV 101/26', `HAZARDOUS OPERATIONS IN AREA BOUND BY ${corners}`),
    feature('NAVAREA IV 999/26', `HAZARDOUS OPERATIONS IN AREA BOUND BY ${corners}`),
    feature('NAVAREA II 123/26', `WIDE BERTH REQUESTED IN AREA BOUND BY ${corners}`, 'UK hydrographic coordinator'));
  const result = await readSeaRestrictions(cache(answer(direct), answer(mirror)), signal, now);
  assert.deepEqual(result.rows.map(row => row.id), ['msi:NAVAREA-IV-101/26', 'msi:NAVAREA-II-123/26']);
  assert.match(result.rows[0].url, /msi\.nga\.mil/);
  assert.equal(result.rows[0].ends, '2026-12-30T10:00:00.000Z');
  assert.match(result.rows[1].url, /navtex\.online/);
  const freshOnly = await readSeaRestrictions(cache(answer(direct), answer(mirror,'stale',now - 60 * 60_000)), signal, now);
  assert.deepEqual(freshOnly.rows.map(row => row.id), ['msi:NAVAREA-IV-101/26']);
  assert.equal(freshOnly.stale, false);
});

test('empty current list differs from unavailable sources and stale list remains dated', async () => {
  const empty = await readSeaRestrictions(cache(failure(), answer(body())), signal, now);
  assert.equal(empty.rows.length, 0);
  const stale = await readSeaRestrictions(cache(failure(), answer(body(), 'stale', now - 60 * 60_000)), signal, now);
  assert.equal(stale.stale, true);
  assert.equal(stale.readAt, '2026-12-28T17:00:00.000Z');
  await assert.rejects(readSeaRestrictions(cache(failure(), failure()), signal, now), /Neither NGA/);
  await assert.rejects(readSeaRestrictions(cache(failure(), answer('{}')), signal, now), /Neither NGA/);
  const abort = AbortSignal.abort();
  await assert.rejects(readSeaRestrictions(cache(failure(), failure()), abort, now), { name:'AbortError' });
});

test('a naval blockade needs a declaration, never a headline, exercise or unrelated polygon', async () => {
  const answerText = body(
    feature('NAVAREA IV 101/26','COAST. NAVAL BLOCKADE IS HEREBY DECLARED IN THE AREA BOUNDED BY '+corners),
    feature('NAVAREA IV 102/26','NAVAL EXERCISE. BLOCKADE IN FORCE WITHIN THE AREA BOUND BY '+corners),
    feature('NAVAREA IV 103/26','REPORT OF AN OIL BLOCKADE. HAZARDOUS OPERATIONS IN AREA BOUND BY '+corners),
    feature('NAVAREA IV 104/26','BLOCKADE IN FORCE IN THE AREA OF THE PORT. SURVEY IN AREA BOUND BY '+corners),
    feature('NAVAREA IV 105/26','BLOCKADE WAS LIFTED. ANCHORING IS PROHIBITED IN AREA BOUND BY '+corners),
  );
  const result = await readSeaRestrictions(cache(failure(),answer(answerText)),signal,now);
  const declarations = result.rows.filter(row=>row.kind==='blockade');
  assert.equal(declarations.length,2);
  assert.deepEqual(declarations.find(row=>row.id.includes('101/26'))?.rings,[polygon]);
  assert.equal(declarations.find(row=>row.id.includes('104/26'))?.rings,undefined);
});
