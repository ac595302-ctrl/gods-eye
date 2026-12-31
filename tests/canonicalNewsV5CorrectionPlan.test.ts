import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { classifyArticleTopics } from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';
import {
  buildCanonicalNewsV5CorrectionPlanItem,
  createCanonicalNewsV5CorrectionPlan,
  type CanonicalNewsV5CorrectionProjectionState,
  type CanonicalNewsV5CorrectionRecord,
} from '../src/features/global-feed/runtime/canonical-news/canonicalNewsV5CorrectionPlan';

const projection = (overrides: Partial<CanonicalNewsV5CorrectionProjectionState> = {}): CanonicalNewsV5CorrectionProjectionState => ({
  id: null,
  projectionPolicy: null,
  status: 'pending',
  reviewStatus: 'pending',
  reviewedBy: null,
  reviewedAt: null,
  worldMemorySourceId: null,
  promotionBatchId: null,
  ...overrides,
});

const record = (overrides: Partial<CanonicalNewsV5CorrectionRecord> = {}): CanonicalNewsV5CorrectionRecord => ({
  articleId: 'article-1',
  articleIdentityKey: 'url:https://example.com/article-1',
  revisionId: 'revision-1',
  revisionNumber: 1,
  title: 'Yemen shipping briefing',
  summary: 'Officials described a shipping route update from Yemen.',
  language: 'en',
  provider: 'rss',
  metadata: {
    articleTopics: classifyArticleTopics({
      title: 'Yemen shipping briefing',
      snippet: 'Officials described a shipping route update from Yemen.',
      language: 'en',
      provider: 'rss',
    }),
  },
  projection: projection(),
  ...overrides,
});

const unchanged = buildCanonicalNewsV5CorrectionPlanItem(record());
assert.equal(unchanged.disposition, 'unchanged');
assert.deepEqual(unchanged.addedAssignmentKeys, []);
assert.deepEqual(unchanged.removedAssignmentKeys, []);
assert.equal(unchanged.applyPreconditions.revisionId, 'revision-1');
assert.equal(unchanged.applyPreconditions.currentProjection.projectionPolicy, null);
assert.equal(unchanged.applyPreconditions.planDigest.length, 16);

const readyTopics = classifyArticleTopics({ title: 'Technology policy update', snippet: 'Technology companies outlined the change.', language: 'und', provider: 'rss' });
const policyOnlyChange = buildCanonicalNewsV5CorrectionPlanItem(record({
  title: 'Technology policy update',
  summary: 'Technology companies outlined the change.',
  language: 'fr',
  metadata: { articleTopics: readyTopics, sourceId: 'rss' },
}));
assert.equal(policyOnlyChange.current.classificationStatus, 'ready');
assert.equal(policyOnlyChange.proposed.classificationStatus, 'needs-review');
assert.equal(policyOnlyChange.disposition, 'would-reclassify', 'policy-only status changes must never be reported as unchanged');

const stale = buildCanonicalNewsV5CorrectionPlanItem(record({
  metadata: { articleTopics: { version: 4, assignments: [] } },
}));
assert.equal(stale.disposition, 'would-reclassify');
assert.equal(stale.current.valid, false);
assert.ok(stale.proposed.assignmentKeys.some((key) => key.startsWith('yemen|place|')));

const legacyRemoval = buildCanonicalNewsV5CorrectionPlanItem(record({
  title: 'A plain wire update',
  summary: 'No supported vocabulary here.',
  metadata: {
    articleTopics: {
      version: 4,
      classifierVersion: 'legacy/4',
      assignments: [{ slug: 'climate', facet: 'subject', relation: 'about' }],
      displayConceptUris: ['urn:gods-eye:article-concept:climate'],
    },
  },
}));
assert.deepEqual(legacyRemoval.removedAssignmentKeys, ['climate|subject|about']);
assert.deepEqual(legacyRemoval.current.displaySlugs, ['climate']);

const ambiguousSources = buildCanonicalNewsV5CorrectionPlanItem(record({
  metadata: { articleTopics: classifyArticleTopics({ title: 'Yemen shipping briefing', snippet: 'Officials described a shipping route update from Yemen.' }) },
  observationSources: [
    { provider: 'rss', producerId: 'source-a' },
    { provider: 'rss', producerId: 'source-b' },
  ],
}));
assert.equal(ambiguousSources.disposition, 'blocked-missing-provenance');
assert.ok(ambiguousSources.warnings.some((warning) => warning.includes('Multiple observation sources')));

const structuredCandidate = {
  raw: 'Iran',
  sourceField: 'rss-category' as const,
  provider: 'nyt-world',
  vocabularyCode: 'glocations',
  facetHint: 'place' as const,
};
const providerTopics = classifyArticleTopics({
  title: 'A wire update',
  snippet: 'A short briefing.',
  provider: 'nyt-world',
  language: 'en',
  candidates: [structuredCandidate],
});
const missingProvenance = buildCanonicalNewsV5CorrectionPlanItem(record({
  title: 'A wire update',
  summary: 'A short briefing.',
  provider: 'nyt-world',
  metadata: { articleTopics: providerTopics },
}));
assert.equal(missingProvenance.disposition, 'blocked-missing-provenance');
assert.ok(missingProvenance.warnings.some((warning) => warning.includes('structured candidates')));

const recoveredProvenance = buildCanonicalNewsV5CorrectionPlanItem(record({
  title: 'A wire update',
  summary: 'A short briefing.',
  provider: 'nyt-world',
  metadata: { articleTopics: providerTopics, articleTopicCandidates: [structuredCandidate] },
}));
assert.equal(recoveredProvenance.disposition, 'unchanged');
assert.equal(recoveredProvenance.inputBasis, 'canonical-title-summary-and-structured-candidates');

const reviewedChange = buildCanonicalNewsV5CorrectionPlanItem(record({
  title: 'Yemen and Iran shipping briefing',
  projection: projection({ id: 'projection-1', status: 'projected', reviewStatus: 'approved', reviewedBy: 'operator' }),
}));
assert.equal(reviewedChange.disposition, 'requires-review');
assert.ok(reviewedChange.warnings.some((warning) => warning.includes('explicit operator')));
assert.equal(reviewedChange.writePlan.worldMemory, 'no-write-in-dry-run');
assert.equal(reviewedChange.preservation.neuralMap, 'no-write-explicit-reviewed-promotion-only');

const summary = createCanonicalNewsV5CorrectionPlan([
  record(),
  record({ metadata: { articleTopics: { version: 4, assignments: [] } } }),
]);
assert.equal(summary.dryRun, true);
assert.equal(summary.scanned, 2);
assert.equal(summary.unchanged, 1);
assert.equal(summary.wouldReclassify, 1);
assert.equal(summary.items.length, 2);

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-news-v5-preview-'));
const priorMemoryDir = process.env.GODS_EYE_WORLD_MEMORY_DIR;
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const store = new IntelRuntimeStore(path.join(directory, 'news.sqlite'));
const db = (store as any).db;

const snapshot = () => ({
  articles: db.prepare('SELECT id, current_revision_id, metadata_json FROM intel_news_articles ORDER BY id').all(),
  revisions: db.prepare('SELECT id, metadata_json FROM intel_news_article_revisions ORDER BY id').all(),
  projections: db.prepare('SELECT id, status, review_status, world_memory_source_id, promotion_batch_id FROM intel_news_memory_projections ORDER BY id').all(),
  worldMemorySources: db.prepare('SELECT id, deleted_at, content_hash FROM intel_world_memory_sources ORDER BY id').all(),
});

try {
  store.ingestCanonicalNewsObservation({
    provider: 'rss',
    producerId: 'news-v5-preview',
    url: 'https://example.com/v5/one',
    title: 'Yemen shipping briefing',
    summary: 'Officials described a shipping route update from Yemen.',
    publisher: 'Example Wire',
    topic: 'WORLD',
  });
  store.ingestCanonicalNewsObservation({
    provider: 'mirror-rss',
    producerId: 'news-v5-preview-mirror',
    url: 'https://example.com/v5/one',
    title: 'Yemen shipping briefing',
    summary: 'Officials described a shipping route update from Yemen.',
    publisher: 'Example Wire',
    topic: 'WORLD',
  });
  store.ingestCanonicalNewsObservation({
    provider: 'rss',
    producerId: 'news-v5-preview',
    url: 'https://example.com/v5/two',
    title: 'CISA cyber storm exercise update',
    summary: 'Critical infrastructure defenders prepared for the exercise.',
    publisher: 'Example Wire',
    topic: 'CYBER',
  });

  const before = snapshot();
  const first = store.previewCanonicalNewsV5Correction({ limit: 1 });
  assert.equal(first.dryRun, true);
  assert.equal(first.scanned, 1);
  assert.equal(first.hasMore, true);
  assert.ok(first.nextCursor);
  const second = store.previewCanonicalNewsV5Correction({ limit: 1, cursor: first.nextCursor || undefined });
  assert.equal(second.scanned, 1);
  assert.equal(second.hasMore, false);
  assert.equal(second.nextCursor, null);
  assert.equal(first.items[0]?.observationSources.length, 2, 'preview must retain every observation source sharing a revision');
  assert.equal(first.items[0]?.disposition, 'blocked-missing-provenance');
  assert.throws(() => store.previewCanonicalNewsV5Correction({ cursor: 'not-a-cursor' }), /Invalid Canonical News V5 correction cursor/);
  assert.deepEqual(snapshot(), before, 'dry-run preview must not mutate canonical, projection, or World Memory storage');
  assert.ok([...first.items, ...second.items].every((item) => item.writePlan.worldMemory === 'no-write-in-dry-run'));

  const promotedInput = store.ingestCanonicalNewsObservation({
    provider: 'rss',
    producerId: 'news-v5-preview-promoted',
    url: 'https://example.com/v5/promoted',
    title: 'Yemen shipping briefing',
    summary: 'Officials described a shipping route update from Yemen.',
    content: 'A reviewed evidence body for the projection diff.',
    publisher: 'Example Wire',
    topic: 'WORLD',
  });
  const approved = store.reviewCanonicalNewsProjection(promotedInput.projection.id, {
    decision: 'approve',
    actor: 'preview-test',
    reason: 'Create a disposable reviewed projection for the read-only diff.',
  });
  const promoted = store.promoteCanonicalNewsProjection(promotedInput.projection.id, {
    actor: 'preview-test',
  });
  const beforeProjectedPreview = snapshot();
  const projectedPlan = store.previewCanonicalNewsV5Correction({ limit: 100 });
  const projectedItem = projectedPlan.items.find((item) => item.revisionId === promotedInput.revision.id);
  assert.ok(projectedItem, 'a promoted revision must be represented in the correction plan');
  assert.equal(projectedItem?.projectionDiff.sourceId, approved.worldMemorySourceId);
  assert.deepEqual(projectedItem?.projectionDiff.addedObjectKeys, []);
  assert.deepEqual(projectedItem?.projectionDiff.removedObjectKeys, []);
  assert.deepEqual(projectedItem?.projectionDiff.changedObjectKeys, []);
  assert.deepEqual(projectedItem?.projectionDiff.addedRelationKeys, []);
  assert.deepEqual(projectedItem?.projectionDiff.removedRelationKeys, []);
  assert.deepEqual(projectedItem?.projectionDiff.changedRelationKeys, []);
  assert.ok((projectedItem?.projectionDiff.sharedConceptKeys.length || 0) > 0);
  assert.equal(promoted.objectCount, projectedItem?.projectionDiff.proposed.objectCount);
  assert.equal(promoted.relationCount, projectedItem?.projectionDiff.proposed.relationCount);
  assert.equal(projectedItem?.applyPreconditions.currentProjection.projectionPolicy, 'candidate_only');
  assert.equal(projectedItem?.applyPreconditions.currentProjection.worldMemorySourceId, approved.worldMemorySourceId);
  assert.equal(projectedItem?.applyPreconditions.planDigest.length, 16);
  assert.deepEqual(snapshot(), beforeProjectedPreview, 'the correction preview must not mutate storage after a projection exists');
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
  if (priorMemoryDir === undefined) delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
  else process.env.GODS_EYE_WORLD_MEMORY_DIR = priorMemoryDir;
}

console.log('Canonical News V5 correction plan tests passed.');
