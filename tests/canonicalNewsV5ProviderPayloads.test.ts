import assert from 'node:assert/strict';
import { classifyArticleTopics } from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';
import { extractRssArticleTopicCandidates } from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopicRssAdapter';
import {
  CANONICAL_NEWS_V5_JSONLD_PROVIDER_FIXTURES,
  CANONICAL_NEWS_V5_RAW_RSS_PROVIDER_FIXTURES,
} from './fixtures/canonicalNewsV5ProviderPayloads';

for (const fixture of CANONICAL_NEWS_V5_RAW_RSS_PROVIDER_FIXTURES) {
  const candidates = extractRssArticleTopicCandidates(fixture.payload, fixture.provider);
  assert.deepEqual(
    candidates.map((candidate) => ({ raw: candidate.raw, sourceField: candidate.sourceField })),
    fixture.expected.map(({ raw, sourceField }) => ({ raw, sourceField })),
    `${fixture.id} must preserve the raw provider field boundary`,
  );
  const result = classifyArticleTopics({
    title: 'A provider dispatch',
    snippet: 'A short article body.',
    provider: fixture.provider,
    language: 'en',
    candidates,
  });
  for (const expected of fixture.expected) {
    assert.ok(
      result.assignments.some((assignment) => assignment.slug === expected.expectedSlug),
      `${fixture.id} must classify ${expected.raw} through the reviewed mapping`,
    );
    assert.ok(
      result.evidence.some((evidence) => evidence.text === expected.raw && evidence.field === expected.sourceField && evidence.provider === fixture.provider),
      `${fixture.id} must retain evidence provenance for ${expected.raw}`,
    );
  }
}

for (const fixture of CANONICAL_NEWS_V5_JSONLD_PROVIDER_FIXTURES) {
  assert.deepEqual(
    extractRssArticleTopicCandidates(fixture.rawPayload, fixture.provider),
    [],
    `${fixture.id} must not treat raw JSON-LD as RSS metadata`,
  );
  const result = classifyArticleTopics({
    title: 'A structured provider dispatch',
    snippet: 'A short article body.',
    provider: fixture.provider,
    language: 'en',
    candidates: fixture.normalizedCandidates,
  });
  assert.ok(result.assignments.some((assignment) => assignment.slug === 'climate' && assignment.relation === 'about'));
  assert.ok(result.assignments.some((assignment) => assignment.slug === 'yemen' && assignment.relation === 'located-at'));
}

console.log('Canonical News V5 provider payload fixtures passed.');
