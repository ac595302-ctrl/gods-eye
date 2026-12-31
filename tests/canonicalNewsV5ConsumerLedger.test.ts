import assert from 'node:assert/strict';
import { articleSemanticText } from '../src/features/global-feed/runtime/for-you/forYouEmbeddingCache';
import { buildProvisionalNewsKnowledge } from '../src/features/global-feed/runtime/sources-review/provisionalNewsKnowledge';
import { buildReaderWorldMemoryPacket, normalizeKnowledgeExtractionPacket } from '../src/features/article-reader/runtime/readerKnowledgePacket';
import { unifiedArticleToCanonicalObservation } from '../src/features/global-feed/server/canonical/canonicalNewsBridge';
import { classifyArticleTopics } from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';

const title = 'Climate policy update in Yemen';
const snippet = 'A climate briefing covers Yemen shipping and public policy.';
const topics = classifyArticleTopics({ title, snippet, provider: 'article-text', language: 'en' });
const article = {
  id: 'consumer-ledger-article',
  title,
  link: 'https://example.test/consumer-ledger',
  pubDate: '2026-09-14T00:00:00.000Z',
  source: 'Example Wire',
  sourceId: 'example-wire',
  contentSnippet: snippet,
  image: '',
  category: 'WORLD',
  tags: ['forged-feed-label', 'finance'],
  articleTopics: topics,
};

const semanticText = articleSemanticText(article);
assert.match(semanticText, /climate/);
assert.match(semanticText, /yemen/);
assert.doesNotMatch(semanticText, /forged-feed-label|finance/);

const provisional = buildProvisionalNewsKnowledge(article);
assert.ok(provisional.classifiers.some((item) => item.dimension === 'article_topic' && item.value === 'climate'));
assert.ok(provisional.classifiers.some((item) => item.dimension === 'feed_scope' && item.value === 'forged-feed-label'));
assert.equal(
  provisional.classifiers.some((item) => item.dimension === 'article_topic' && item.value === 'forged-feed-label'),
  false,
);

const readerPacket = normalizeKnowledgeExtractionPacket({
  synopsis: snippet,
  classifiers: [],
  entities: [],
  events: [],
  connections: [],
  causalLinks: [],
  evidence: [{ localRef: 'headline', quote: title, sourceField: 'title', supports: [] }],
  uncertainties: [],
}, {
  kind: 'article',
  title,
  content: snippet,
  url: article.link,
  publisher: article.source,
  publishedAt: article.pubDate,
  extractionMethod: 'structured-source',
});
const readerProjection = buildReaderWorldMemoryPacket({
  packet: readerPacket,
  worldMemoryId: 'consumer-ledger-reader',
  tags: ['forged-feed-label'],
  articleTopicSource: { title, snippet, articleTopics: topics },
});
assert.ok(readerProjection.tags?.includes('climate'));
assert.ok(readerProjection.tags?.includes('yemen'));
assert.equal(readerProjection.tags?.includes('forged-feed-label'), false);
assert.deepEqual(readerProjection.metadata?.articleTopics, topics);

const trustedCandidate = {
  raw: 'Iran',
  sourceField: 'rss-category' as const,
  provider: 'nyt-world',
  vocabularyCode: 'glocations',
  facetHint: 'place' as const,
};
const serverObservation = unifiedArticleToCanonicalObservation({
  ...article,
  url: article.link,
  sourceId: 'nyt-world',
  provider: 'rss',
  title: 'A provider dispatch',
  contentSnippet: 'A short dispatch.',
  articleTopics: classifyArticleTopics({ title: 'Forged client topic', candidates: [trustedCandidate] }),
  articleTopicCandidates: [trustedCandidate],
}, 'WORLD');
const admittedTopics = serverObservation.metadata.articleTopics as typeof topics;
assert.ok(admittedTopics.assignments.some((assignment) => assignment.slug === 'iran'));
assert.equal(admittedTopics.assignments.some((assignment) => assignment.slug === 'yemen'), false);
assert.equal(admittedTopics.assignments.some((assignment) => assignment.slug === 'forged-client-topic'), false);

console.log('Canonical News V5 consumer ledger and poisoned-input boundaries passed.');
