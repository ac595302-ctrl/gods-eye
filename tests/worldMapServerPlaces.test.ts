import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

// News program pass 2 (4 Dec 2026): places are decided on the server. A new News revision shortens the place sweep's
// rest, so it is placed in about a minute; World Map asks the server for the places of the articles it shows and
// runs no geolocation of its own. An unresolved answer is no point; explicit metadata coordinates still win.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-server-places-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORLD_MEMORY_KEY: 'server-places-disposable-world-memory-key' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { recomputeCanonicalNewsRevisionPlaces, scheduleArticlePlaceMaintenance } = await import('../src/platform/memory/server/articlePlaceMaintenance');
const { onNewsRevisionCreated } = await import('../src/platform/memory/server/newsRevisionSignal');
const { createArticlePlaceService, registerArticlePlaceRoute } = await import('../src/features/world-map/server/articlePlaceRoutes');
const { extractNewsGeoPointBatch, newsArticlePlaceItem, flashEventPlaceItem, newsCityGazetteerReady, releaseNewsCityGazetteer } = await import('../src/features/world-map/runtime/geographic-data/newsGeoExtraction');
const { articlePlaceKey } = await import('../src/features/world-map/runtime/geographic-data/articlePlaceRequest');
const store = new IntelRuntimeStore(path.join(root, 'memory.sqlite')) as any;
const observe = (id: string, title: string, summary: string) => store.ingestCanonicalNewsObservation({ provider: 'fixture', producerId: 'fixture', externalId: id, url: `https://example.test/${id}`, title, summary, publisher: 'Example Wire', publishedAt: '2026-12-04T00:00:00Z', observedAt: '2026-12-04T00:00:00Z' }).revision;
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
try {
  // 1. A new revision signals once; the same text seen again does not.
  let signals = 0;
  const unsubscribe = onNewsRevisionCreated(() => { signals += 1; });
  const valencia = observe('valencia', 'Flooding forces evacuations in Valencia, Spain', 'Emergency services in Valencia said rivers burst their banks overnight.');
  observe('valencia', 'Flooding forces evacuations in Valencia, Spain', 'Emergency services in Valencia said rivers burst their banks overnight.');
  assert.equal(signals, 1, 'one signal per new revision');
  unsubscribe();
  await recomputeCanonicalNewsRevisionPlaces(store, { dryRun: false });

  // 2. The sweep: a nudge while resting brings the next run forward; nudges before the first pass do nothing.
  let runs = 0, listener: () => void = () => undefined;
  const run = (async () => { runs += 1; return { dryRun: false, scanned: 0, updated: 0, unchanged: 0, skipped: 0, resolved: 0, needsReview: 0, unresolved: 0, hasMore: false, nextCursor: null, complete: true }; }) as any;
  const sweep = scheduleArticlePlaceMaintenance(store, { run, startDelayMs: 40, idleMs: 60_000, nudgeDelayMs: 5, nudgeGapMs: 0, subscribe: next => { listener = next; return () => { listener = () => undefined; }; }, log: () => undefined });
  listener(); await wait(20);
  assert.equal(runs, 0, 'a nudge does not start the first pass early');
  await wait(60);
  assert.equal(runs, 1, 'the first pass runs after its start delay');
  listener(); listener(); listener();
  await wait(40);
  assert.equal(runs, 2, 'nudges arriving together share one run, long before the 60 s rest ends');
  sweep.stop(); listener(); await wait(20);
  assert.equal(runs, 2, 'a stopped sweep ignores nudges');

  // 3. The place service: stored places first, the rest resolved from the text sent, answers cached.
  let loads = 0;
  const load = async () => { loads += 1; return Promise.all([import('../src/features/world-map/runtime/geographic-data/articlePlaceResolver'), import('../src/features/world-map/runtime/geographic-data/newsGeoExtraction')]) as any; };
  const service = createArticlePlaceService({ store: () => store, load, releaseAfterMs: 30 });
  const storedOnly = await service.places([{ key: 'revision:' + valencia.id, revisionId: valencia.id, title: 'ignored when stored' }]);
  assert.equal((storedOnly['revision:' + valencia.id] as any).place.label, 'Valencia', 'a retained revision answers with its stored place');
  assert.equal(loads, 0, 'stored places load no catalogue');
  const live = await service.places([
    { key: 'url:https://example.test/porto', title: 'Fire damages homes in Porto', summary: 'Firefighters in Porto worked overnight.' },
    { key: 'url:https://example.test/earnings', title: 'Quarterly earnings beat expectations', summary: 'Analysts raised their targets.' },
  ]);
  assert.equal((live['url:https://example.test/porto'] as any).place.label, 'Porto');
  assert.equal(live['url:https://example.test/earnings'].status, 'unresolved', 'no place is answered as unresolved, not guessed');
  await service.places([{ key: 'url:https://example.test/porto', title: 'Fire damages homes in Porto', summary: 'Firefighters in Porto worked overnight.' }]);
  assert.equal(loads, 1, 'the same text is answered from the cache');
  assert.equal(newsCityGazetteerReady(), true, 'the catalogue stays while World Map asks');
  await wait(60);
  assert.equal(newsCityGazetteerReady(), false, 'and is given back after the quiet time');
  // Memory did not answer (22 Dec 2026, "The stories could not be read."): the place comes from the text that was sent.
  const said: string[] = [], tell = console.error; console.error = (line: string) => { said.push(String(line)); };
  try {
    const unanswered = createArticlePlaceService({ store: () => store, reads: () => ({ articlePlaces: async () => { throw new TypeError('This database connection is busy executing a query'); } }), load, releaseAfterMs: 30 });
    const answer = await unanswered.places([{ key: 'k', revisionId: valencia.id, title: 'Flooding forces evacuations in Valencia, Spain', summary: 'Emergency services in Valencia said rivers burst their banks overnight.' }]);
    assert.equal((answer.k as any).place.label, 'Valencia', 'a failed Memory read takes no story away');
    unanswered.stop();
  } finally { console.error = tell; }
  assert.deepEqual(said, ['[GodsEyeDiagnostic]{"kind":"article-places-failed","part":"kept","articles":1}'], 'the log says why, without any text');
  await wait(60);
  service.stop();

  // 4. The route: bounded input, local operator only.
  const app = express();
  const routeService = registerArticlePlaceRoute(app, { read: (_req, _res, next) => next(), store: () => store });
  const server = app.listen(0); await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api/world-map/article-places`;
  const post = (body: unknown, headers: Record<string, string> = {}) => fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  try {
    assert.equal((await post({ items: [{ key: 'x' }] })).status, 400, 'a title is required');
    assert.equal((await post({ items: Array.from({ length: 251 }, (_, i) => ({ key: `k${i}`, title: 't' })) })).status, 400, 'at most 250 articles');
    assert.equal((await post({ items: [{ key: 'x', title: 't' }] }, { Authorization: 'Bearer gek_v1.agent' })).status, 403, 'agent keys cannot read places');
    const ok = await post({ items: [{ key: 'revision:' + valencia.id, revisionId: valencia.id, title: 'x' }] });
    assert.equal(ok.status, 200);
    const location = await (await post({ items: [
      { key: 'url:https://example.test/earnings', title: 'The quarterly report is in', source: 'NBC News' },
      { key: 'url:https://example.test/unknown', title: 'The quarterly report is in', source: 'Unrated Example' },
    ] })).json();
    assert.equal(location.places['url:https://example.test/earnings'].status, 'unresolved');
    assert.equal(location.sourceAreas['url:https://example.test/earnings'].countryCode, 'US');
    assert.equal(location.sourceAreas['url:https://example.test/earnings'].eventLocation, false);
    assert.equal(location.sourceAreas['url:https://example.test/unknown'], undefined);
    assert.equal((await ok.json()).places['revision:' + valencia.id].place.label, 'Valencia');
  } finally { server.close(); routeService.stop(); }

  // 5. World Map builds points only from server answers.
  const article = { id: 'a1', title: 'Flooding forces evacuations in Valencia, Spain', link: 'https://example.test/valencia-live', source: 'Example Wire', pubDate: '2026-12-04T00:00:00Z', contentSnippet: 'Rivers burst their banks in Valencia.' } as any;
  const item = newsArticlePlaceItem(article);
  assert.equal(item.key, articlePlaceKey(article)); assert.equal(item.title, article.title); assert.equal('url' in item, false, 'the web address is not sent');
  const lisbonPlace = { ...storedOnly['revision:' + valencia.id], place: { ...(storedOnly['revision:' + valencia.id] as any).place, label: 'Lisbon', lat: 38.72, lng: -9.14, placePath: undefined, evidence: [], spans: [] } };
  assert.equal(extractNewsGeoPointBatch({ articles: [article], places: new Map([[item.key, lisbonPlace]]) })[0].locationName, 'Lisbon', 'the server answer is used');
  assert.equal(extractNewsGeoPointBatch({ articles: [article], places: new Map([[item.key, live['url:https://example.test/earnings']]]) }).length, 0, 'an unresolved answer is no point, even when the page could guess');
  assert.equal(extractNewsGeoPointBatch({ articles: [article], places: new Map() }).length, 0, 'no answer is no point');
  const quake = { id: 'q1', title: 'M4.8 earthquake', summary: 'Shaking reported.', source: 'USGS', timestamp: '2026-12-04T00:00:00Z', metadata: { lat: 35.2, lng: 139.1 } } as any;
  assert.equal(flashEventPlaceItem(quake).key, 'flash:q1');
  const quakePoint = extractNewsGeoPointBatch({ flashEvents: [quake], places: new Map() })[0];
  assert.equal(quakePoint.lat, 35.2, 'explicit metadata coordinates still place a record without an answer');
  releaseNewsCityGazetteer();
  assert.equal(newsCityGazetteerReady(), false);

  // 6. The page: no city catalogue on open; every news pass passes the server answers.
  const page = fs.readFileSync('src/features/world-map/ui/index.tsx', 'utf8');
  assert.equal(/setCityIndexReady|cityIndexReady/.test(page), false, 'World Map no longer waits for a city catalogue');
  assert.equal((page.match(/warmNewsCityGazetteer\(/g) || []).length, 1, 'the catalogue loads only through the typed-search helper');
  for (const call of page.match(/extractNewsGeoPointBatch\(\{[^}]*\}\)/g) || []) assert.match(call, /places/, `${call} uses server places`);
  for (const call of page.match(/createNewsLayerGeoPoints\(\{[\s\S]*?\}\)\)/g)?.slice(1) || []) assert.match(call, /places/, 'saved layers use server places');
  console.log('New revisions are placed within a minute; World Map shows server places and runs no geolocation of its own.');
} finally { store.close(); fs.rmSync(root, { recursive: true, force: true }); }
