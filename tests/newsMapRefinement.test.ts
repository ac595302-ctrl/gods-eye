import assert from 'node:assert/strict';
import { compactPersistedNews, repairLegacyNewsCache } from '../src/store/useNewsStore';
import { resolveNewsLocationDetailed, newsGeoCacheStats } from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';
import { MapResearchContexts } from '../src/features/ask-ai/server/research/mapContexts';
import { FeedResearchSourceIndex } from '../src/features/ask-ai/server/research/feedSources';
import { ResearchService } from '../src/features/ask-ai/server/research/researchService';
import type { ResearchEngine, ResearchEvent } from '../src/shared/externalResearch';

const articles = Array.from({ length: 12 }, (_, index) => ({ id: `story-${index}`, title: 'A complete headline', source: 'Desk', link: `https://example.com/${index}`, pubDate: '2026-09-29', contentSnippet: 'This complete description must survive saving, refreshing and tab switches.', image: '' }));
const compacted = compactPersistedNews({ state: { globalNews: { WORLD: articles }, commandCenterNews: articles, sportsNews: articles, globalFeedPages: { all: { pages: { '1': articles }, pageFetchedAt: { '1': 12 }, updatedAt: 12 } } } }) as any;
for (const rows of [compacted.state.globalNews.WORLD, compacted.state.commandCenterNews, compacted.state.sportsNews, compacted.state.globalFeedPages.all.pages['1']]) {
  assert.equal(rows.length, 12);
  for (const row of rows) assert.equal(row.contentSnippet, articles[0].contentSnippet, 'array index cannot become the snippet length');
}
const repaired = repairLegacyNewsCache({ ...compacted.state, lastFetchedGlobal: { WORLD: 123 }, globalNews: { WORLD: [{ ...articles[0], contentSnippet: 'H…' }, articles[1]] } });
assert.equal(repaired.globalNews!.WORLD[0].id, articles[0].id);
assert.equal(repaired.globalNews!.WORLD[0].contentSnippet, '');
assert.equal(repaired.globalNews!.WORLD[1].contentSnippet, articles[1].contentSnippet);
assert.deepEqual(repaired.lastFetchedGlobal, {});
assert.equal(repaired.globalFeedPages!.all.pageFetchedAt['1'], 0);

const input = { title: 'Flooding in Tokyo shuts roads', summary: 'Emergency teams in Tokyo evacuated homes.' };
const first = resolveNewsLocationDetailed(input)!;
const before = newsGeoCacheStats().hits;
first.label = 'Mutation must not leak'; first.evidence.length = 0;
const cached = resolveNewsLocationDetailed(input)!;
assert.notEqual(cached.label, first.label);
assert.ok(cached.evidence.length);
assert.equal(newsGeoCacheStats().hits, before + 1);
assert.notEqual(resolveNewsLocationDetailed({ ...input, title: 'Flooding in London shuts roads', summary: 'Emergency teams in London evacuated homes.' })?.label, cached.label, 'changed evidence invalidates the match');
const absent = { title: 'xyzzy plover frobnicate' };
assert.equal(resolveNewsLocationDetailed(absent), null);
const misses = newsGeoCacheStats().hits;
assert.equal(resolveNewsLocationDetailed(absent), null);
assert.equal(newsGeoCacheStats().hits, misses + 1, 'negative results are cached too');
assert.ok(newsGeoCacheStats().characters <= 1_000_000);

const index = new FeedResearchSourceIndex(':memory:');
const storm = { ...articles[0], title: 'Tropical Storm Polo floods Mexico', contentSnippet: 'Polo rainfall and evacuations in Sonora.' };
const unrelated = { ...articles[1], title: 'Financial aid in Mexico', contentSnippet: 'University aid applications.' };
index.register([storm, unrelated]);
const db = (index as any).db;
const changes = () => Number(db.prepare('SELECT total_changes() as n').get().n);
const total = changes(); index.register([storm, unrelated]);
assert.equal(changes(), total, 'unchanged articles produce no FTS or metadata write churn');
const ftsRow = db.prepare('SELECT rowid FROM feed_research_fts WHERE id=?').get(storm.id).rowid;
index.register([{ ...storm, image: 'https://example.com/storm.jpg' }]);
assert.equal(db.prepare('SELECT rowid FROM feed_research_fts WHERE id=?').get(storm.id).rowid, ftsRow);
assert.deepEqual((await index.search('Polo Mexico', 12, false, false)).map(item => item.id), [storm.id], 'strict research retrieval excludes generic country overlap');
assert.equal((await index.search('Polo Mexico', 12, false, true)).length, 2, 'explicit broadening remains available');

const snapshot = { camera: { lat: 30, lng: -97, range: 10000 }, layers: [{ id: 'newsWorld', name: 'World News', enabled: true, loaded: 35 }], points: Array.from({ length: 35 }, (_, i) => ({ id: `pin-${i}`, title: `Storm point ${i}`, layerId: 'newsWorld', lat: 30, lng: -97, image:'https://publisher.example/source.jpg' })), notices: [] };
const contexts = new MapResearchContexts(); const old = contexts.put(snapshot);
for (let i = 0; i < 4; i++) contexts.put(snapshot);
assert.equal(contexts.get(old), null, 'only four snapshots are retained');
assert.throws(() => contexts.put({ ...snapshot, camera: { lat: 100, lng: 0 } }));
let plan = false;
const engine: ResearchEngine = {
  id: 'codex', login: async () => ({ status: 'unsupported' }), dispose: async () => {},
  status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: [] }] }),
  run: async input => {
    assert.match(input.prompt, /WHOLE available map/);
    assert.match(input.prompt, /proactively/i);
    assert.ok(input.tools.some(tool => tool.name === 'map_context'));
    const read = await input.callTool('map_context', { query: 'Storm', offset: 20 }) as any;
    assert.equal(read.totalPoints, 35); assert.equal(read.points.length, 15);
    assert.equal(read.layers[0].loaded, 35); assert.equal(read.camera.range, 10000);
    assert.match(read.notices[0], /Captured by host/);
    const missing = await input.callTool('research_ui', { action: 'map-layer', layerId: 'unknown', enabled: true }) as any;
    assert.ok(missing.error);
    const change = await input.callTool('research_ui', { action: 'map-focus', lat: 30, lng: -97 }) as any;
    assert.equal(Boolean(change.error), plan);
    return 'The map contains storm events [C1].';
  },
};
const service = new ResearchService({ engines: [engine], feedSources: index, scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'fixture', invoke: async () => { throw Error('No account access'); } });
for (const mode of ['default', 'plan'] as const) {
  plan = mode === 'plan'; const events: ResearchEvent[] = [];
  await service.runFeed({ requestKey: crypto.randomUUID(), engine: 'codex', model: 'fixture', question: 'Inspect and focus the map', selectedIds: [], surface: 'map', mapContextId: service.mapContexts.put(snapshot), mediaMode: 'rich', allowUiControl: true, mode }, event => events.push(event), new AbortController().signal);
  const completion = events.find(event => event.type === 'completed');
  assert.equal(completion?.type === 'completed' && completion.state, 'completed', JSON.stringify(events));
  assert.equal(events.filter(event => event.type === 'ui').length, plan ? 0 : 1);
  assert.ok(events.some(event => event.type === 'citation' && event.citation.provider === 'map'));
  assert.ok(events.some(event=>event.type==='citation'&&event.citation.provider==='map'&&event.citation.image===snapshot.points[0].image));
  assert.ok(events.some(event=>event.type==='view'&&event.view.points[0]?.image===snapshot.points[0].image),'The captured research reading view retains source media');
}
index.close();
console.log('News cache, precise retrieval, bounded geolocation memo and Ask Map tests passed.');
