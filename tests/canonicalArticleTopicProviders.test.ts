import assert from 'node:assert/strict';
import {
  ARTICLE_TOPIC_PROVIDER_MAPPINGS,
  defaultArticleTopicRelation,
  isQualifiedArticleTopicMetadata,
  resolveArticleTopicProviderMapping,
} from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopicProviders';
import { classifyArticleTopics } from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';
import { extractConfiguredFeedTopicCandidates, extractRssArticleTopicCandidates } from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopicRssAdapter';

assert.ok(ARTICLE_TOPIC_PROVIDER_MAPPINGS.length >= 5);
assert.equal(
  resolveArticleTopicProviderMapping({
    provider: 'nyt-world',
    sourceField: 'rss-category',
    vocabularyCode: 'glocations',
  })?.id,
  'nyt-article-search',
);
for (const candidate of [
  { provider: 'nyt-evil', sourceField: 'rss-category' as const },
  { provider: 'ap-spoof', sourceField: 'rss-category' as const },
  { provider: 'unknown', sourceField: 'jsonld-content-location' as const, vocabularyUri: 'https://schema.org.evil/contentLocation' },
  { provider: 'unknown', sourceField: 'jsonld-content-location' as const, vocabularyUri: 'https://evil.example/schema.org/contentLocation' },
  { provider: 'unknown', sourceField: 'jsonld-content-location' as const, vocabularyUri: 'https://schema.org/contentLocation' },
]) {
  assert.equal(resolveArticleTopicProviderMapping(candidate), undefined, `unverified provenance must not be trusted: ${JSON.stringify(candidate)}`);
}
assert.equal(
  resolveArticleTopicProviderMapping({
    provider: 'Associated Press',
    sourceField: 'rss-category',
  })?.id,
  'associated-press-metadata',
);
assert.equal(
  resolveArticleTopicProviderMapping({
    provider: 'reader-schema',
    sourceField: 'jsonld-content-location',
    vocabularyUri: 'https://schema.org/contentLocation',
  })?.id,
  'schema-org-article',
);
assert.equal(
  resolveArticleTopicProviderMapping({
    provider: 'notnyt',
    sourceField: 'rss-category',
    vocabularyCode: 'unrelated',
  }),
  undefined,
  'a substring of a provider name must not grant structured-metadata trust',
);
assert.equal(isQualifiedArticleTopicMetadata({ provider: 'unknown', sourceField: 'dateline', raw: 'Yemen' }), true);
assert.equal(isQualifiedArticleTopicMetadata({ provider: 'unknown', sourceField: 'rss-category', raw: 'Yemen' }), false);
assert.equal(defaultArticleTopicRelation({ sourceField: 'jsonld-content-location' }), 'located-at');
assert.equal(defaultArticleTopicRelation({ sourceField: 'dateline' }), 'originated-from');
assert.equal(defaultArticleTopicRelation({ sourceField: 'rss-category' }), 'about');
assert.equal(defaultArticleTopicRelation({ sourceField: 'rss-category', relationHint: 'mentions' }), 'mentions');

const nytLocation = classifyArticleTopics({
  title: 'A wire update',
  candidates: [{
    raw: 'Iran',
    sourceField: 'rss-category',
    provider: 'nyt-world',
    vocabularyCode: 'glocations',
    facetHint: 'place',
  }],
});
assert.equal(nytLocation.assignments.some((assignment) => assignment.slug === 'iran'), true);

const unknownLocation = classifyArticleTopics({
  title: 'A wire update',
  candidates: [{
    raw: 'Iran',
    sourceField: 'rss-category',
    provider: 'notnyt',
    vocabularyCode: 'glocations',
    facetHint: 'place',
  }],
});
assert.equal(unknownLocation.assignments.some((assignment) => assignment.slug === 'iran'), false);

const dateline = classifyArticleTopics({ title: 'A wire update', dateline: 'Yemen — 13 September 2026' });
assert.equal(dateline.assignments.find((assignment) => assignment.slug === 'yemen')?.relation, 'originated-from');

const datelineCandidate = classifyArticleTopics({
  title: 'A wire update',
  candidates: [{ raw: 'Yemen', sourceField: 'dateline', provider: 'unknown-feed', facetHint: 'place' }],
});
const datelineAssignment = datelineCandidate.assignments.find((assignment) => assignment.slug === 'yemen');
assert.equal(datelineAssignment?.relation, 'originated-from');
assert.equal(datelineAssignment?.method, 'deterministic-rule', 'dateline evidence is a rule-derived origin, not publisher-controlled metadata');
assert.notEqual(datelineAssignment?.creator, 'provider:unknown-feed');

const contentLocation = classifyArticleTopics({
  title: 'A wire update',
  candidates: [{
    raw: 'Yemen',
    sourceField: 'jsonld-content-location',
    provider: 'reader-schema',
    vocabularyUri: 'https://schema.org/contentLocation',
    facetHint: 'place',
  }],
});
assert.equal(contentLocation.assignments.find((assignment) => assignment.slug === 'yemen')?.relation, 'located-at');

const rawNytCandidates = extractRssArticleTopicCandidates({
  category: [{ _: 'Iran', $: { scheme: 'https://data.nytimes.com/glocations', type: 'place' } }],
  keywords: 'Data Privacy; Cybersecurity',
}, 'nyt-world');
assert.equal(rawNytCandidates.length, 3);
assert.deepEqual(rawNytCandidates.map((candidate) => candidate.provider), ['nyt-world', 'nyt-world', 'nyt-world']);
assert.equal(rawNytCandidates[0]?.vocabularyUri, 'https://data.nytimes.com/glocations');
assert.equal(rawNytCandidates[0]?.facetHint, 'place');
const rawNytTopics = classifyArticleTopics({ title: 'A wire update', candidates: rawNytCandidates, provider: 'nyt-world' });
assert.ok(rawNytTopics.assignments.some((assignment) => assignment.slug === 'iran'));
assert.ok(rawNytTopics.assignments.some((assignment) => assignment.slug === 'data-privacy'));

const forgedRssCandidates = extractRssArticleTopicCandidates({
  category: [{ _: 'Iran', $: { scheme: 'https://schema.org.evil/contentLocation', type: 'place' } }],
}, 'unknown-feed');
assert.equal(classifyArticleTopics({ title: 'A wire update', candidates: forgedRssCandidates }).assignments.length, 0);

const nflSection = extractConfiguredFeedTopicCandidates('cbs-sports-nfl', ['sports', 'nfl', 'american-football', 'us']);
assert.deepEqual(nflSection.map((candidate) => candidate.raw), ['sports', 'nfl', 'american-football'],
  'publisher origin/region tags must not become article-place claims');
const nflSectionTopics = classifyArticleTopics({ title: 'Injury update', candidates: nflSection, provider: 'cbs-sports-nfl' });
assert.ok(nflSectionTopics.assignments.some((assignment) => assignment.slug === 'american-football'));
assert.equal(nflSectionTopics.assignments.some((assignment) => assignment.slug === 'united-states'), false);
assert.deepEqual(
  extractConfiguredFeedTopicCandidates('google-sports', ['sports', 'nfl']),
  [],
  'search-query scope cannot masquerade as publisher-controlled article taxonomy',
);

console.log('Canonical article topic provider mapping tests passed.');
