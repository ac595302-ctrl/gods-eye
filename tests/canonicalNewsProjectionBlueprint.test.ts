import assert from 'node:assert/strict';
import {
  buildCanonicalNewsProjectionBlueprint,
  describeCanonicalNewsProjectionBlueprint,
  diffCanonicalNewsProjection,
} from '../src/features/global-feed/runtime/canonical-news/canonicalNewsProjectionBlueprint';
import { articleTopicKnowledgeAssignments, classifyArticleTopics } from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';

const articleTopics = classifyArticleTopics({
  title: 'Yemen shipping briefing',
  snippet: 'Officials described a shipping route update from Yemen.',
  language: 'en',
  provider: 'rss',
});

const blueprint = buildCanonicalNewsProjectionBlueprint({
  articleId: 'article-1',
  revisionId: 'revision-1',
  title: 'Yemen shipping briefing',
  summary: 'Officials described a shipping route update from Yemen.',
  publisher: 'Example Wire',
  articleTopics,
});
const described = describeCanonicalNewsProjectionBlueprint(blueprint);

assert.equal(described.relations[0]?.key, 'relation:mentions');
assert.equal(blueprint.objects.every((entry) => entry.object.metadata?.originSourceId == null), true,
  'a dry-run blueprint must not invent or persist an origin source');
assert.equal(blueprint.objects.some((entry) => String(entry.object.metadata?.upstreamId).startsWith('canonical-news-')), true);

const same = diffCanonicalNewsProjection(
  { sourceId: 'world-memory-source-1', ...described },
  described,
);
assert.deepEqual(same.addedObjectKeys, []);
assert.deepEqual(same.removedObjectKeys, []);
assert.deepEqual(same.changedObjectKeys, []);
assert.deepEqual(same.addedRelationKeys, []);
assert.deepEqual(same.removedRelationKeys, []);
assert.deepEqual(same.changedRelationKeys, []);
assert.ok(same.sharedConceptKeys.length > 0, 'canonical concepts must be recognized as shared graph identities');

const changed = describeCanonicalNewsProjectionBlueprint(buildCanonicalNewsProjectionBlueprint({
  articleId: 'article-1',
  revisionId: 'revision-1',
  title: 'CISA cyber storm exercise update',
  summary: 'Critical infrastructure defenders prepared for the exercise.',
  publisher: 'Example Wire',
  articleTopics: classifyArticleTopics({
    title: 'CISA cyber storm exercise update',
    snippet: 'Critical infrastructure defenders prepared for the exercise.',
    language: 'en',
    provider: 'rss',
  }),
}));
const changedDiff = diffCanonicalNewsProjection(
  { sourceId: 'world-memory-source-1', ...described },
  changed,
);
assert.ok(changedDiff.addedObjectKeys.length > 0 || changedDiff.removedObjectKeys.length > 0);
assert.ok(changedDiff.addedRelationKeys.length > 0 || changedDiff.removedRelationKeys.length > 0);

const denseTopics = classifyArticleTopics({
  title: 'Banking markets rise after Federal Reserve inflation update',
  snippet: 'The economy reacted to monetary policy and interest rates.',
  provider: 'finance-wire',
});
assert.equal(denseTopics.displayConceptUris.length, 3);
assert.ok(denseTopics.assignments.length > denseTopics.displayConceptUris.length);
const denseBlueprint = buildCanonicalNewsProjectionBlueprint({
  articleId: 'article-dense',
  revisionId: 'revision-dense',
  title: 'Banking markets rise after Federal Reserve inflation update',
  summary: 'The economy reacted to monetary policy and interest rates.',
  publisher: 'Example Wire',
  articleTopics: denseTopics,
});
// Organizations, companies and persons are not made topics here: their identity is decided elsewhere.
assert.equal(denseBlueprint.promotableAssignments.length,
  articleTopicKnowledgeAssignments(denseTopics).filter((entry) => ['subject', 'place', 'event'].includes(entry.facet)).length,
  'the three-chip card limit must not truncate evidence-backed memory concepts');
assert.equal(denseBlueprint.relations.filter((relation) => relation.relation.relationType === 'tagged_with').length,
  denseBlueprint.promotableAssignments.length);

{
  // F-060: projected records carry truthful epistemic classes, never the legacy fallback.
  const byRef = new Map(blueprint.objects.map((row: any) => [row.clientRef, row.object]));
  assert.equal((byRef.get('article') as any)?.epistemicClass, 'evidence');
  assert.equal((byRef.get('publisher') as any)?.epistemicClass, 'raw_observation');
  for (const row of blueprint.objects as any[]) if (String(row.clientRef).startsWith('concept-')) assert.equal(row.object.epistemicClass, 'derived_classification');
  assert.ok(!(blueprint.objects as any[]).some(row => row.object.epistemicClass === 'legacy_candidate'));
}
console.log('Canonical News projection blueprint tests passed.');
