import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { FeedResearchSourceIndex } from '../src/features/ask-ai/server/research/feedSources';
import { ResearchService } from '../src/features/ask-ai/server/research/researchService';
import { ResearchError, toolFailureText } from '../src/features/ask-ai/server/research/researchError';
import { MAP_CONTEXT_BYTES, readMapContext } from '../src/features/ask-ai/server/research/mapContextRead';
import { askMapAnswerPlaces } from '../src/features/world-map/runtime/askMapAnswerPlaces';
import { collapseSteps, runFlow, stepLabel, type RunStep } from '../src/features/ask-ai/ui/research/runCardModel';
import { shownEffort } from '../src/features/ask-ai/runtime/researchSelection';
import { checkCitations, clearCitationLinkCache } from '../src/platform/citations/server/citationCheck';
import { citationCheckText } from '../src/shared/citationIntegrity';
import { readCitationCheckResult } from '../src/platform/citations/client/citationClient';
import { mapSnapshotSchema, type MapResearchPoint } from '../src/shared/mapResearch';
import type { ResearchCitation, ResearchEngine, ResearchEvent } from '../src/shared/externalResearch';

// F-431 (12 Dec 2026): Ask Map answers with their own places. SYNTHETIC records only; no model and no network.

// ---- The captured map as it was on that day: cameras first, then reports with long texts and addresses.
const cameras: MapResearchPoint[] = Array.from({ length: 300 }, (_, index) => ({ id: `camera-${index}`, title: `Loop 1 at Exit ${index}`, lat: 30.2 + index / 1000, lng: -97.7, layerId: 'cctv', source: 'State road cameras' }));
const PLACES = [['Kyiv', 50.45, 30.52], ['Gaza', 31.5, 34.47], ['Washington, DC', 38.9, -77.04], ['Miami', 25.76, -80.19], ['Europe', 50, 10]] as const;
const reports: MapResearchPoint[] = Array.from({ length: 90 }, (_, index) => { const [place, lat, lng] = PLACES[index % 9 < 4 ? 0 : index % 9 < 6 ? 1 : index % 9 < 7 ? 2 : index % 9 < 8 ? 3 : 4]; return {
  id: `report-${index}`, title: `Synthetic report ${index} from ${place}`, summary: 'A synthetic sentence about the event. '.repeat(31), lat, lng, layerId: 'newsWorld', source: index % 2 ? 'Reuters' : 'Harbor Daily', place,
  url: `https://publisher${index}.example/world/${'long-path-'.repeat(18)}${index}`, image: `https://images.example/${'q'.repeat(1800)}${index}.jpg`, date: new Date(Date.UTC(2026, 11, 12, 12) - index * 60_000).toISOString() }; });
const quakes: MapResearchPoint[] = [{ id: 'quake-1', title: 'M 5.1 - 40 km S of a synthetic coast', lat: -8, lng: 120, layerId: 'earthquakes', source: 'USGS', date: '2026-12-12T09:00:00Z' }];
const snapshot = mapSnapshotSchema.parse({ camera: { lat: 30, lng: -97, range: 9_000_000 }, notices: ['Synthetic snapshot'],
  layers: [{ id: 'cctv', name: 'Road cameras', enabled: true, loaded: 300 }, { id: 'newsWorld', name: 'World News', enabled: true, loaded: 90 }, { id: 'earthquakes', name: 'Earthquakes', enabled: true, loaded: 1 }, { id: 'aviation', name: 'Aircraft', enabled: false, loaded: 0 }],
  points: [...cameras, ...reports, ...quakes] });

// The old page: the next twenty records in the map's own order. Reports went over the engine's 64,000 bytes, cameras did not.
const oldPage = (from: number) => Buffer.byteLength(JSON.stringify({ layers: snapshot.layers, points: snapshot.points.slice(from, from + 20) }));
assert.ok(oldPage(0) < 8_000 && oldPage(300) > 64_000, 'the fault this test guards against');
assert.ok(readMapContext(snapshot, {}).points.every(point => point.id.startsWith('report-')), 'the first page starts with reports, not cameras');

const index = new FeedResearchSourceIndex(':memory:');
index.register([{ id: 'feed-1', title: 'Synthetic harbour strike in Gaza', source: 'Harbor Daily', link: 'https://publisher4.example/feed-1', pubDate: '2026-12-12T11:00:00Z', contentSnippet: 'A synthetic harbour excerpt.' }]);
let firstPage: any;
const engine: ResearchEngine = {
  id: 'codex', login: async () => ({ status: 'unsupported' }), dispose: async () => {},
  status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: [] }] }),
  run: async input => {
    let offset: number | null = 0, pages = 0; const seen = new Set<string>();
    while (offset !== null && pages < 14) {
      const page: any = await input.callTool('map_context', { offset });
      assert.equal(page.error, undefined); assert.ok(Buffer.byteLength(JSON.stringify(page)) < 64_000, 'every page fits in one tool result');
      firstPage ??= page; pages++;
      for (const point of page.points) { assert.ok(!seen.has(point.id), 'no record comes twice'); seen.add(point.id); assert.equal(point.image, undefined); assert.match(point.citationId, /^C\d+$/); }
      offset = page.nextOffset;
    }
    assert.ok(pages > 10, 'more reads than the old ceiling of ten');
    const news: any = await input.callTool('feed_search', { query: 'harbour strike' });
    assert.equal(news.error, undefined, 'the news search still works after many map pages'); assert.equal(news.sources.length, 1);
    const dated: any = await input.callTool('feed_search', { query: 'harbour', from: '2026-12-12', to: '2026-12-13' });
    assert.equal(dated.error, undefined, 'a dated news search is accepted on the map too');
    const only: any = await input.callTool('map_context', { kind: 'places' });
    assert.equal(only.matched, 300); assert.ok(only.points.every((point: any) => point.layerId === 'cctv'));
    const layer: any = await input.callTool('map_context', { layerId: 'earthquakes' });
    assert.deepEqual(layer.points.map((point: any) => point.id), ['quake-1']);
    const wrong: any = await input.callTool('map_context', { layer: 'earthquakes' });
    assert.match(wrong.error, /kind \(reports, events or places\)/, 'a wrong argument says what to use');
    for (let reads = 0; reads < 40; reads++) { const more: any = await input.callTool('map_context', { query: 'Kyiv' }); if (more.error) { assert.match(more.error, /read the map 40 times/); return 'Kyiv leads the reports [C1].'; } }
    throw Error('the map reads have no bound');
  },
};
const service = new ResearchService({ engines: [engine], feedSources: index, scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'fixture', invoke: async () => { throw Error('No account access'); } });
const events: ResearchEvent[] = [];
await service.runFeed({ requestKey: crypto.randomUUID(), engine: 'codex', model: 'fixture', question: 'Which places have the most reporting?', selectedIds: [], surface: 'map', mapContextId: service.mapContexts.put(snapshot) }, event => events.push(event), new AbortController().signal);
const completion = events.find(event => event.type === 'completed');
assert.equal(completion?.type === 'completed' && completion.state, 'completed', JSON.stringify(completion));
assert.deepEqual(firstPage.reportsByPlace.rows.slice(0, 2).map((row: any) => [row.place, row.reports]), [['Kyiv', 40], ['Gaza', 20]], 'which places have the most reporting needs no paging');
assert.ok(Buffer.byteLength(JSON.stringify(firstPage)) < MAP_CONTEXT_BYTES + 4_000);
const steps = events.flatMap(event => event.type === 'trace' && event.trace.state === 'completed' ? [event.trace.summary] : []);
assert.ok(steps.includes('Read the map: layers and newest reports') && steps.includes("Read the map's events on Earthquakes") === false && steps.includes("Read the map's records on Earthquakes") && steps.includes("Read the map's places"));
await service.dispose(); index.close();
assert.equal(toolFailureText(new ResearchError('tool_budget', 'This answer reached its retrieval limit of 10 reads.')), 'This answer reached its retrieval limit of 10 reads.');
assert.equal(toolFailureText(new Error('/private/file is locked')), 'Research tool failed.', 'an inner error never reaches the model');
assert.match(toolFailureText(new Error('x'), true), /took too long/);

// ---- The answer's own places.
const stories = reports.map(point => ({ id: point.id, title: point.title, source: point.source!, place: point.place!, lat: point.lat, lng: point.lng, at: Date.parse(point.date!), articleIds: [`news_article_${point.id}`], url: point.url, layerIds: ['newsWorld'] }));
const cite = (id: string, provider: ResearchCitation['provider'], remoteId: string, url?: string): ResearchCitation => ({ id, provider, remoteId, title: remoteId, ...(url ? { url } : {}) });
const citations = [cite('C1', 'map', 'camera-0'), cite('C2', 'map', 'camera-1'), cite('C3', 'map', 'report-4'), cite('C4', 'news', 'feed-9', reports[7].url), cite('C5', 'map', 'quake-1'), cite('C6', 'map', 'camera-2')];
const view = { version: 1 as const, surface: 'map' as const, capturedAt: 1, truncated: false, note: '', nodes: [], edges: [], points: cameras.slice(0, 20).map((point, index) => ({ id: point.id, citationId: `C${index + 1}`, title: point.title, lat: point.lat, lng: point.lng, layerId: point.layerId, source: point.source })) };
const places = askMapAnswerPlaces({ answer: 'Most reports are in Kyiv, then Gaza [C3]. Reports from Miami are fewer [C4]. European capitals and Europe follow.', citations, points: snapshot.points, stories, view });
assert.deepEqual(places.map(place => place.name), ['Kyiv', 'Gaza', 'Miami'], 'the places the answer names and cites, in its order; never what the run only looked at, and no whole region');
assert.equal(places[1].id, 'report-4', 'the cited report speaks for its place'); assert.equal(places[2].id, 'report-7', 'an article cited by its address is found on the map');
assert.equal(places[0].reports, 40); assert.ok(places.every(place => place.source && place.layerId === 'newsWorld'));
assert.deepEqual(askMapAnswerPlaces({ answer: 'A quake struck offshore [C5], and one road camera shows the queue [C6].', citations, points: snapshot.points, stories, view }).map(place => [place.name, place.layerId]),
  [[quakes[0].title, 'earthquakes'], [cameras[2].title, 'cctv']], 'an event or a camera is a place of the answer only when the answer cites it');
assert.deepEqual(askMapAnswerPlaces({ answer: 'No record on this map answers that. Washingtonia is a palm.', citations, points: snapshot.points, stories, view }), [], 'no place named: no chips');
assert.deepEqual(askMapAnswerPlaces({ answer: 'Washington DC leads.', citations: [], points: snapshot.points, stories }).map(place => place.name), ['Washington, DC']);
assert.deepEqual(askMapAnswerPlaces({ answer: 'The queue [C2].', citations, points: [], stories: [], view }).map(place => place.id), ['camera-1'], 'a reopened answer keeps its cited places without the old snapshot');
assert.deepEqual(askMapAnswerPlaces({ answer: '', citations, points: snapshot.points, stories, view }), []);
const linked = askMapAnswerPlaces({ answer: `[A report](${reports[4].url}) says so. The address https://x.example/Miami names no place.`, citations: [], points: snapshot.points, stories });
assert.equal(linked[0].name, 'Gaza');

// ---- Repeated steps.
const step = (id: string, summary: string, state: RunStep['state'] = 'completed', extra: Partial<RunStep> = {}): RunStep => ({ id, tool: 'map_context', summary, state, startedAt: Number(id.slice(1)), endedAt: Number(id.slice(1)) + 1, ...extra });
const rows = collapseSteps([step('T1', 'Read the map', 'completed', { itemCount: 20 }), step('T2', 'Search: harbour'), step('T3', 'Read the map', 'completed', { itemCount: 20 }), step('T4', 'Read the map', 'failed', { error: 'No answer' }), step('T5', 'Read the map', 'completed', { itemCount: 4 })]);
assert.deepEqual(rows.map(stepLabel), ['Search: harbour', 'Read the map', 'Read the map (3 times)']);
assert.equal(rows[1].state, 'failed', 'a failure is never folded into the ones that worked'); assert.equal(rows[2].itemCount, 44); assert.equal(rows[2].id, 'T5');
const flow = runFlow(Array.from({ length: 9 }, (_, at) => step(`T${at}`, 'Read the map')), 100);
assert.deepEqual(flow.items.map(item => item.title), ['Read the map (9 times)']);

// ---- The reasoning control: the closed button and the slider name one level.
assert.deepEqual(shownEffort({ efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' }), { level: 'medium', at: 1 });
assert.deepEqual(shownEffort({ efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' }, 'high'), { level: 'high', at: 2 });
assert.deepEqual(shownEffort({ efforts: ['low', 'high'], defaultEffort: 'gone' }), { level: 'low', at: 0 });
assert.deepEqual(shownEffort({ efforts: ['low', 'high'] }, 'max'), { level: 'max', at: -1 }, 'a level the model does not offer is not shown as its first one');
assert.deepEqual(shownEffort(null), { level: '', at: -1 });

// ---- A site that refuses programs says nothing about the citation; the app's own copy of the article does.
clearCitationLinkCache();
const status: Record<string, number> = { 'https://closed.example/kept': 403, 'https://closed.example/summary': 401, 'https://closed.example/unknown': 403, 'https://open.example/page': 200 };
let reads = 0;
const checked = await checkCitations({ citations: [...Object.keys(status), 'https://inside.example/x'].map((url, at) => ({ key: `C${at + 1}`, url })) }, {
  fetch: (async (url: string) => { if (url.includes('inside')) throw Error('Private address is not allowed'); return { response: new Response(null, { status: status[url] }), finalUrl: url }; }) as any,
  reads: () => ({ feedReferences: async ([{ url }]) => { reads++; return [url.includes('unknown') ? { status: 'missing' } : { status: 'available', objectId: url.includes('kept') ? 'article-kept' : 'article-summary' }]; },
    record: async id => id.startsWith('article-') ? { object: { createdAt: '2026-12-12T10:00:00Z', description: 'A summary.' }, readerSource: id === 'article-kept' ? { text: 'The publisher text.' } : null } : null }),
});
const [kept, summaryOnly, unknown, open, inside] = checked.checks;
assert.deepEqual(kept.held, { since: '2026-12-12T10:00:00Z', text: true }); assert.match(citationCheckText(kept), /answers people, not automatic checks\. The app has kept this article since .*2026.*, with the publisher’s text\.$/);
assert.match(citationCheckText(summaryOnly), /with its summary\.$/); assert.equal(unknown.held, undefined); assert.match(citationCheckText(unknown), /so open it to confirm\.$/);
assert.equal(citationCheckText(open), 'The link opens.'); assert.equal(inside.link.verdict, 'not-checked'); assert.match(citationCheckText(inside), /not on the public web/);
assert.deepEqual([checked.summary.unanswered, checked.summary.held, checked.summary.unverified], [3, 2, 2]); assert.equal(reads, 3, 'an open link costs no Memory read');
assert.ok(readCitationCheckResult(JSON.parse(JSON.stringify(checked)))); assert.equal(readCitationCheckResult({ ...checked, checks: [{ ...kept, held: { since: 4, text: true } }] }), null);
console.log('Ask Map answers show the places they name and cite; every map page fits, and news searches keep working after many map reads.');
