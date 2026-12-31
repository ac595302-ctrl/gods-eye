import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Backlog items 6 and 3. The Library filters one canonical collection by origin app, with no
// copies. Send to World Map uses only saved places, never a guessed coordinate, and Report
// Studio gets an unsent draft of canonical references. Neither starts model work.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-library-origin-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORLD_MEMORY_KEY: 'library-origin-disposable-world-memory-key' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { memoryOriginLabel } = await import('../src/shared/memoryOriginLabel');
const { worldMapSendPlan, reportStudioSendPlan, SENT_REPORTING_LAYER_ID } = await import('../src/features/global-feed/ui/newsSendPlans');
const { ARTICLE_PLACE_RESOLVER_VERSION, ARTICLE_PLACE_SCHEMA } = await import('../src/features/world-map/runtime/geographic-data/articlePlace');
const { createNewsLayerGeoPoints } = await import('../src/features/world-map/runtime/geographic-data/newsGeoExtraction');
const store = new IntelRuntimeStore(path.join(root, 'memory.sqlite')) as any;
try {
  const source = (id: string, app: string) => store.ingestWorldMemoryPacket({ id, title: 'Record ' + id, sourceApp: app, sourceKind: 'app_data', scopeKey: 'fixture', text: 'Synthetic ' + id, sensitivity: 'internal' }, { materializeCanonical: false }).source;
  const a = source('wm_fixture_a', 'analytics'), a2 = source('wm_fixture_a2', 'analytics'), b = source('wm_fixture_b', 'notepad'), gone = source('wm_fixture_c', 'world-map');
  const objectA = store.upsertWorldMemoryObject({ canonicalKey: 'fixture:a', kind: 'evidence', displayLabel: 'From analytics' }, { sourceId: a.id });
  const objectB = store.upsertWorldMemoryObject({ canonicalKey: 'fixture:b', kind: 'evidence', displayLabel: 'From notepad' }, { sourceId: b.id });
  store.deleteWorldMemorySource(gone.id, { reason: 'operator_revoked' });
  assert.deepEqual(store.readMemoryOrigins().origins, ['analytics', 'notepad'], 'each live app once; a withdrawn source does not list its app');
  assert.match(JSON.stringify(store.db.prepare("EXPLAIN QUERY PLAN SELECT min(source_app) FROM intel_world_memory_sources WHERE source_app>''").all()), /idx_intel_world_memory_sources_lookup/, 'the origin list reads the index, not every large row');
  const list = (apps?: string[]) => store.listWorldMemoryObjects({ ...(apps ? { provenance: { apps } } : {}), limit: 50, includeTotal: false, policyProfile: 'operator-catalog' }).objects.map((o: any) => o.id).sort();
  assert.deepEqual(list(['analytics']), [objectA.id], 'the filter is the existing provenance read');
  assert.deepEqual(list(['notepad']), [objectB.id]);
  assert.deepEqual(list(), [objectA.id, objectB.id].sort(), 'no filter keeps the whole collection');
  void a2;
  assert.equal(memoryOriginLabel('global-feed'), 'Global Feed');
  assert.equal(memoryOriginLabel('intel-search-history'), 'Earlier Intel Search chats');
  assert.equal(memoryOriginLabel('some_new-app'), 'Some new app', 'an unknown app stays readable');
  assert.equal(memoryOriginLabel('global-feed:WORLD'), 'Global Feed · World');

  const place = (label: string, lat: number, lng: number, status = 'resolved') => ({ schemaVersion: ARTICLE_PLACE_SCHEMA, resolverVersion: ARTICLE_PLACE_RESOLVER_VERSION, inputDigest: 'x', basis: 'source_supported_place_mention', eventLocation: false, status, place: { label, lat, lng, region: 'europe', precision: 'city', confidence: 0.8, method: 'deterministic', evidence: [], spans: [] } });
  const item = (id: string, articlePlace?: unknown) => ({ reference: { articleId: id, revisionId: 'rev-' + id }, objectId: 'obj-' + id, article: { id, title: 'Article ' + id, source: 'Fixture Wire', link: 'https://example.test/' + id, pubDate: '2026-10-30', contentSnippet: 'Snippet ' + id, image: '', canonicalArticleId: id, canonicalRevisionId: 'rev-' + id, ...(articlePlace ? { articlePlace } : {}) } }) as any;
  const plan = worldMapSendPlan([item('a', place('Lisbon', 38.72, -9.14)), item('b'), item('c', { ...place('X', 1, 1), resolverVersion: 'older' }), item('d', place('Porto', 41.15, -8.61, 'needs-review'))], 7);
  assert.equal(plan.placed, 2); assert.equal(plan.total, 4);
  assert.equal(plan.layer!.id, SENT_REPORTING_LAYER_ID);
  assert.deepEqual(plan.layer!.articles.map((a: any) => a.id), ['a', 'd'], 'articles without a current saved place are left off, not pinned');
  assert.deepEqual(plan.focus, { lat: 38.72, lng: -9.14, title: 'Article a' });
  assert.deepEqual(worldMapSendPlan([item('b')]), { placed: 0, total: 1, layer: null, focus: null }, 'no saved place, no map send');
  const points = createNewsLayerGeoPoints({ layerId: plan.layer!.id, layerName: plan.layer!.name, query: '', locationName: plan.layer!.locationName, lat: plan.layer!.lat, lng: plan.layer!.lng, region: plan.layer!.region, articles: plan.layer!.articles });
  assert.deepEqual(points.map((p) => [p.locationName, p.lat]), [['Lisbon', 38.72], ['Porto', 41.15]], 'each point uses its own saved place, not the layer anchor');
  assert.equal(points[0].pinned, false);

  const report = reportStudioSendPlan([item('a'), item('b')]);
  assert.match(report.question, /these 2 articles/);
  for (const expected of ['Article a', 'https://example.test/b', 'rev-a', 'obj-b', 'Snippet b']) assert.ok(report.context.includes(expected), expected);
  const { prepareReportContext } = await import('../src/features/report-studio/runtime/reportContext');
  const prepared = prepareReportContext(report)!;
  assert.ok(prepared.chunks.join('').includes('rev-b'), 'Report Studio accepts the draft context');
  console.log('Library filters by origin over one collection; sends use saved places and unsent drafts.');
} finally { store.close(); fs.rmSync(root, { recursive: true, force: true }); }
