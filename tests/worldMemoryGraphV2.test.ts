import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { createWorldMemoryGraphV2Page } from '../src/platform/memory/server/worldMemoryGraphV2';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-graph-v2-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const store = new IntelRuntimeStore(path.join(directory, 'runtime.sqlite'));

function waitForNextMillisecond() {
  const started = Date.now();
  while (Date.now() === started) {
    // Unique updated_at values keep offset pages ordered by insert recency.
  }
}

try {
  for (let index = 0; index < 6; index += 1) {
    waitForNextMillisecond();
    store.upsertWorldMemoryObject({
      id: `graph-v2-object-${index}`,
      kind: index % 2 ? 'event' : 'entity',
      subtype: index % 2 ? 'event' : 'organization',
      displayLabel: index === 0 ? 'Graph V2 Seed 0 graphv2alphauniq' : `Graph V2 Seed ${index}`,
      reviewStatus: 'verified',
      metadata: {
        sourceApp: 'test-suite',
        sourceKind: 'fixture',
        originSourceId: `fixture-source-${index % 2}`,
        url: `https://example.test/story-${index}`,
        ...(index===0 ? {canonicalEventKey:'global-feed:harbor-fire',coverageClusterId:'coverage/Harbor-A',storyClusterId:'Story-A',eventKey:'Harbor/Fire-A',eventId:'event_4b1931a75d'} : index===5 ? {canonicalEventKey:'x'.repeat(513),coverageClusterId:['not-an-identifier']} : {}),
        knowledgeExtraction: { objects: Array.from({ length: 200 }, (_, item) => ({ item, payload: 'x'.repeat(100) })) },
        objects: Array.from({ length: 200 }, (_, item) => ({ item, payload: 'y'.repeat(100) })),
      },
    });
  }
  store.upsertWorldMemoryRelation({
    sourceObjectId: 'graph-v2-object-0',
    targetObjectId: 'graph-v2-object-1',
    relationType: 'linked_to',
    status: 'verified',
    confidence: 0.9,
    metadata: {
      canonicalTopicUri: 'urn:gods-eye:news-topic:graph-v2',
      canonicalTopicFacet: 'subject',
      canonicalTopicRelation: 'about',
      canonicalTopicEvidenceIds: ['headline:0-8'],
      canonicalTopicEvidenceStrength: 0.9,
      canonicalTopicClassifierVersion: 'canonical-news-topics-v5',
      canonicalTopicTaxonomyVersion: 'canonical-news-taxonomy-v5',
      heavyweightEvidencePacket: Array.from({ length: 100 }, () => 'not-for-graph-pages'),
    },
  });

  const first = createWorldMemoryGraphV2Page(store, { query: 'Graph V2 Seed', limit: 2 });
  assert.equal(first.counts.returnedSeeds, 2);
  assert.equal(first.counts.returnedNodes, 2, 'a graph page must respect the requested total node budget');
  assert.equal(first.counts.totalMatchingSeeds, null, 'exact seed pages must not invent a COUNT total');
  assert.equal(first.counts.remainingSeeds, null);
  assert.equal(first.counts.hasMore, true);
  assert.ok(first.cursor);
  assert.equal(first.graphRevision, store.getWorldMemoryGraphRevision());
  assert.equal(first.counts.seedClassificationExact, true);
  assert.equal(first.seedNodes[0]?.metadata?.sourceApp, 'test-suite');
  assert.equal(first.seedNodes[0]?.metadata?.knowledgeExtraction, undefined, 'graph pages must omit heavyweight extraction packets');
  assert.equal(first.seedNodes[0]?.metadata?.objects, undefined, 'graph pages must omit embedded object collections');
  assert.equal(first.seedNodes[0]?.metadata?.canonicalEventKey, undefined, 'oversized event metadata must not inflate graph pages');
  assert.equal(first.seedNodes[0]?.metadata?.coverageClusterId, undefined, 'collection-valued metadata is not an opaque event identifier');
  assert.equal(first.counts.supportingSources, 2, 'origin source identity must survive compact graph reads');
  assert.ok(JSON.stringify(first).length < 30_000, 'a two-node graph page must remain compact');

  // This query has one matching seed but its verified relation points to an
  // object outside the seed page. With a total node budget of two, Graph V2
  // must return one seed + one context endpoint instead of amputating the edge.
  const connected = createWorldMemoryGraphV2Page(store, { query: 'graphv2alphauniq', limit: 2 });
  assert.equal(connected.seedNodes.length, 1);
  assert.equal(connected.seedNodes[0]?.id, 'graph-v2-object-0');
  assert.equal(connected.seedNodes[0]?.metadata?.canonicalEventKey,'global-feed:harbor-fire','retained event grouping must survive the real compact projection');
  assert.equal(connected.seedNodes[0]?.metadata?.coverageClusterId,'coverage/Harbor-A');
  assert.equal(connected.seedNodes[0]?.metadata?.storyClusterId,'Story-A');
  assert.equal(connected.seedNodes[0]?.metadata?.eventKey,'Harbor/Fire-A');
  assert.equal(connected.seedNodes[0]?.metadata?.eventId,'event_4b1931a75d');
  assert.equal(connected.counts.returnedNodes, 2);
  assert.ok(connected.contextNodes.some((node) => node.id === 'graph-v2-object-1'), 'a relation endpoint on a later seed page must be returned as bounded context');
  assert.ok(connected.edges.some((edge) => edge.sourceNodeKey === 'object:graph-v2-object-0' && edge.targetNodeKey === 'object:graph-v2-object-1'), 'cross-page canonical relations must not be amputated');
  const connectedEdge = connected.edges.find((edge) => edge.sourceNodeKey === 'object:graph-v2-object-0' && edge.targetNodeKey === 'object:graph-v2-object-1');
  assert.equal(connectedEdge?.metadata?.canonicalTopicRelation, 'about');
  assert.equal(connectedEdge?.metadata?.canonicalTopicUri, 'urn:gods-eye:news-topic:graph-v2');
  assert.deepEqual(connectedEdge?.metadata?.canonicalTopicEvidenceIds, ['headline:0-8']);
  assert.equal(connectedEdge?.metadata?.heavyweightEvidencePacket, undefined, 'graph edges must omit heavyweight evidence packets');

  const second = createWorldMemoryGraphV2Page(store, { query: 'Graph V2 Seed', limit: 2, cursor: first.cursor });
  assert.equal(second.counts.returnedSeeds, 2);
  assert.equal(second.counts.hasMore, true);
  assert.equal(second.counts.totalMatchingSeeds, null);
  assert.ok(second.cursor);
  assert.notDeepEqual(second.seedNodes.map((node) => node.id), first.seedNodes.map((node) => node.id));

  const seen = new Set([...first.seedNodes, ...second.seedNodes].map((node) => node.id));
  let cursor = second.cursor;
  let pages = 2;
  while (cursor) {
    const page = createWorldMemoryGraphV2Page(store, { query: 'Graph V2 Seed', limit: 2, cursor });
    assert.equal(page.counts.hasMore, Boolean(page.cursor));
    assert.equal(page.counts.totalMatchingSeeds, null);
    page.seedNodes.forEach((node) => seen.add(node.id));
    cursor = page.cursor;
    pages += 1;
    assert.ok(pages < 8, 'cursor pagination must terminate without a COUNT total');
  }
  assert.equal(seen.size, 6, 'every matching seed must remain reachable from hasMore/cursor');

  assert.throws(
    () => createWorldMemoryGraphV2Page(store, { query: 'Graph V2 Seed', limit: 2, cursor: 'not-a-valid-cursor' }),
    (error: unknown) => (error as { statusCode?: number }).statusCode === 400,
    'malformed cursors must fail closed',
  );

  const normalizedLimit = createWorldMemoryGraphV2Page(store, { query: 'Graph V2 Seed', limit: Number.NaN });
  assert.equal(normalizedLimit.counts.returnedSeeds, 6, 'non-finite limits must fall back to a bounded default');

  store.upsertWorldMemoryObject({ kind: 'entity', subtype: 'organization', displayLabel: 'Graph V2 Revision Change' });
  assert.throws(
    () => createWorldMemoryGraphV2Page(store, { query: 'Graph V2 Seed', limit: 2, cursor: first.cursor }),
    (error: unknown) => (error as { statusCode?: number }).statusCode === 409,
    'a cursor from an older graph revision must fail closed',
  );

  const filtered = createWorldMemoryGraphV2Page(store, { sourceIds: ['missing-source'], limit: 2 });
  assert.equal(filtered.counts.seedClassificationExact, true, 'source-scoped canonical pages now have exact seed/cursor accounting');
  assert.equal(filtered.counts.returnedNodes, 0, 'unknown sources must never broaden scope');
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
  delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
}

const graphV2Source = fs.readFileSync('src/platform/memory/server/worldMemoryGraphV2.ts', 'utf8');
assert.match(graphV2Source, /includeTotal:\s*false/);
assert.match(graphV2Source, /hasMore,/);
assert.doesNotMatch(graphV2Source, /includeTotal:\s*true/);

const neuralMap = fs.readFileSync('src/features/neural-map/ui/index.tsx', 'utf8');
assert.match(neuralMap, /graphV2PageHasMore/);
assert.doesNotMatch(neuralMap, /remainingSeeds > 0/);
assert.doesNotMatch(neuralMap, /totalEligible > retainedCount/);

const analysis = fs.readFileSync('src/features/neural-map/ui/legacy-reports/AnalysisPanel.tsx', 'utf8');
assert.match(analysis,/Historical reports retain their original scope and revision/);
assert.match(neuralMap,/graphV2PageHasMore/);
assert.match(analysis,/listWorldMemoryAnalyses[\s\S]*?limit:20/);

console.log('World Memory Graph API V2 tests passed.');
