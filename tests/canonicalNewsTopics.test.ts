import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unifiedArticleToCanonicalObservation } from '../src/features/global-feed/server/canonical/canonicalNewsBridge';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { classifyArticleTopics } from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';
import { readSourceGraphs } from '../src/platform/memory/server/storage/sourceGraphs';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'canonical-news-topics-'));
const priorMemoryDir = process.env.GODS_EYE_WORLD_MEMORY_DIR;
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const store = new IntelRuntimeStore(path.join(directory, 'news.sqlite'));
const article = (id: string, title: string, snippet: string) => ({
  id, title, link: '', url: '', pubDate: '2026-09-09T00:00:00Z', source: 'Example Wire', sourceId: 'example',
  contentSnippet: snippet, image: '', category: 'raw-category', tags: ['raw-tag'], provider: 'rss' as const,
});
try {
  const firstArticle = {
    ...article('a', 'Middle East climate briefing', 'Regional climate developments'),
    sourceId: 'nyt-world',
    articleTopicCandidates: [{
      raw: 'Data Privacy',
      sourceField: 'rss-category' as const,
      provider: 'nyt-world',
      facetHint: 'subject' as const,
      order: 0,
    }],
    articleTopics: classifyArticleTopics({
      title: 'Middle East climate briefing',
      snippet: 'Regional climate developments',
      candidates: [{
        raw: 'Data Privacy',
        sourceField: 'rss-category',
        provider: 'nyt',
        facetHint: 'subject',
        order: 0,
      }],
    }),
    biasRating: 'center' as const,
    factualityRating: 'high' as const,
    sourceRatingBasis: 'registered-source' as const,
    sourceRatingScope: 'source' as const,
    sourceRatingConfidence: 0.92,
  };
  const first = store.ingestCanonicalNewsObservation(unifiedArticleToCanonicalObservation(firstArticle, 'world'));
  const second = store.ingestCanonicalNewsObservation(unifiedArticleToCanonicalObservation(article('b', 'Middle East climate outlook', 'Regional climate developments'), 'world'));
  assert.notEqual(first.article.id, second.article.id, 'distinct URL-less headlines remain distinct');
  assert.equal(first.observation.metadata.articleTopics !== undefined, true);
  const firstTopics = first.observation.metadata.articleTopics as ReturnType<typeof classifyArticleTopics>;
  assert.deepEqual(new Set(firstTopics.assignments.map((assignment) => assignment.slug)), new Set(['middle-east', 'climate', 'data-privacy']));
  assert.equal(first.observation.metadata.biasRating, 'center');
  assert.equal(first.observation.metadata.factualityRating, 'high');
  assert.equal(first.observation.metadata.sourceRatingBasis, 'registered-source');
  assert.equal(first.observation.metadata.sourceRatingScope, 'source');
  assert.equal(store.getCanonicalNewsProjectionQueueSummary().pending, 2);

  const db = (store as unknown as { db: { prepare(sql: string): { all(...args: unknown[]): any[]; get(...args: unknown[]): any; run(...args: unknown[]): unknown } } }).db;
  const baselineObjects = db.prepare('SELECT COUNT(*) AS n FROM intel_world_memory_objects').get().n;
  const baselineRelations = db.prepare('SELECT COUNT(*) AS n FROM intel_world_memory_relations').get().n;
  const approved = store.reviewCanonicalNewsProjection(first.projection.id, { decision: 'approve', actor: 'test', operatorLabel: 'test' });
  const approvedSecond = store.reviewCanonicalNewsProjection(second.projection.id, { decision: 'approve', actor: 'test', operatorLabel: 'test' });
  assert.equal(approved.item.projection.reviewedBy, 'local-owner');
  assert.equal(approved.item.projection.operatorLabel, 'test');
  assert.equal(approved.item.projection.status, 'projected');
  const sourceId = approved.worldMemorySourceId;
  const secondSourceId = approvedSecond.worldMemorySourceId;
  assert.ok(sourceId);
  assert.ok(secondSourceId);
  const source = db.prepare('SELECT * FROM intel_world_memory_sources WHERE id = ?').get(sourceId);
  const metadata = JSON.parse(source.metadata_json);
  assert.deepEqual(new Set(JSON.parse(source.tags_json)), new Set(['middle-east', 'climate', 'data-privacy']));
  assert.equal(metadata.sourceRevisionId, first.revision.id);
  assert.equal(metadata.classifierVersion, 5);
  assert.equal(JSON.parse(source.tags_json).length, 3);
  assert.equal(metadata.sourceRatingStatus, 'rated');
  assert.equal(metadata.sourceBiasRating, 'center');
  assert.equal(metadata.sourceFactualityRating, 'high');
  assert.equal(metadata.sourceRatingBasis, 'registered-source');
  assert.equal(metadata.sourceRatingScope, 'source');
  // Each source's derived graph (one stored value per source, storage/sourceGraphs.ts).
  const graphs = readSourceGraphs((store as any).db, [sourceId, secondSourceId]);
  const tagNode = graphs.get(sourceId)!.nodes.find((node) => node.kind === 'tag' && node.label === 'middle-east');
  const secondTagNode = graphs.get(secondSourceId)!.nodes.find((node) => node.kind === 'tag' && node.label === 'middle-east');
  assert.ok(tagNode?.node_key);
  assert.equal(secondTagNode?.node_key, tagNode.node_key);
  const tagged = [...graphs.values()].flatMap((graph) => graph.edges).filter((edge) => edge.relation === 'tagged_with' && edge.target_node_key === tagNode.node_key);
  assert.equal(tagged.length, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM intel_world_memory_objects').get().n - baselineObjects, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM intel_world_memory_relations').get().n - baselineRelations, 0);
  const writesBefore = db.prepare('SELECT COUNT(*) AS n FROM intel_world_memory_sources').get().n;
  const repeated = store.reviewCanonicalNewsProjection(first.projection.id, { decision: 'approve', actor: 'test' });
  assert.equal(repeated.replayed, true);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM intel_world_memory_sources').get().n, writesBefore);

  const observationBefore = db.prepare('SELECT metadata_json FROM intel_news_observations WHERE id = ?').get(first.observation.id).metadata_json;
  db.prepare('UPDATE intel_news_observations SET metadata_json = ? WHERE id = ?').run(JSON.stringify({ legacy: true }), first.observation.id);
  const sameObservation = store.ingestCanonicalNewsObservation(unifiedArticleToCanonicalObservation(firstArticle, 'world'));
  assert.equal(sameObservation.observation.metadata.articleTopics !== undefined, true);
  assert.notEqual(db.prepare('SELECT metadata_json FROM intel_news_observations WHERE id = ?').get(first.observation.id).metadata_json, JSON.stringify({ legacy: true }));
  assert.equal(JSON.parse(observationBefore).articleTopics !== undefined, true);

  const changedStructuredEvidence = {
    ...firstArticle,
    articleTopicCandidates: [{
      raw: 'Iran',
      sourceField: 'rss-category' as const,
      provider: 'nyt-world',
      vocabularyCode: 'glocations',
      facetHint: 'place' as const,
      order: 0,
    }],
  };
  const changedStructured = store.ingestCanonicalNewsObservation(unifiedArticleToCanonicalObservation(changedStructuredEvidence, 'world'));
  assert.notEqual(changedStructured.revision.id, first.revision.id, 'structured evidence changes must create a new canonical revision even when article text is unchanged');
  assert.equal(changedStructured.article.id, first.article.id);
  assert.ok((changedStructured.revision.metadata.articleTopics as ReturnType<typeof classifyArticleTopics>).assignments.some((assignment) => assignment.slug === 'iran'));

  const displayVariant = { ...article('c', 'Middle East climate briefing', 'Regional climate developments'), publisherDisplayName: 'Example Wire (clean)' };
  const variant = store.ingestCanonicalNewsObservation(unifiedArticleToCanonicalObservation(displayVariant, 'world'));
  assert.equal(variant.article.id, first.article.id);
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
  if (priorMemoryDir === undefined) delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
  else process.env.GODS_EYE_WORLD_MEMORY_DIR = priorMemoryDir;
}

console.log('Canonical news topic persistence tests passed.');
