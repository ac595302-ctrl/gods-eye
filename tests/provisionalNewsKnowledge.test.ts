import assert from 'node:assert/strict';
import { buildProvisionalNewsKnowledge } from '../src/features/global-feed/runtime/sources-review/provisionalNewsKnowledge';
import { normalizeKnowledgeExtractionPacket } from '../src/features/article-reader/runtime/readerKnowledgePacket';
import { classifyArticleTopics } from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';

const participantArticle = {
  id: 'article-2',
  title: 'Acme Corporation meets Northstar Group in Doha',
  link: 'https://example.com/acme-northstar-doha',
  pubDate: '2026-07-13T14:00:00.000Z',
  source: 'Example Wire',
  contentSnippet: 'Acme Corporation and Northstar Group discussed the reported project in Doha.',
  image: '',
  category: 'BUSINESS',
};
const provisional = buildProvisionalNewsKnowledge(participantArticle);
assert.equal(provisional.provenance.extractionMethod, 'feed-provisional');
const provisionalTopics = classifyArticleTopics({ title: participantArticle.title, snippet: participantArticle.contentSnippet });
assert.deepEqual(
  provisional.classifiers.filter((item) => item.dimension === 'article_topic').map((item) => item.slug),
  provisionalTopics.assignments.map((assignment) => assignment.slug),
);
assert.ok(provisional.classifiers.filter((item) => item.dimension === 'article_topic').every((item) => item.evidence?.text));
const taxonomyProjection = buildProvisionalNewsKnowledge({
  ...participantArticle,
  title: 'NBA star guard signs with Dallas',
  contentSnippet: 'The basketball player joined a new team.',
});
const basketballClassifier = taxonomyProjection.classifiers.find((item) => item.dimension === 'article_topic' && item.slug === 'basketball');
assert.ok(basketballClassifier, 'specific subject evidence must survive the provisional Reader projection');
const denseProjection = buildProvisionalNewsKnowledge({
  ...participantArticle,
  title: 'Banking markets rise after Federal Reserve inflation update',
  contentSnippet: 'The economy reacted to monetary policy and interest rates.',
});
const denseClassifierSlugs = denseProjection.classifiers
  .filter((item) => item.dimension === 'article_topic')
  .map((item) => item.slug);
assert.ok(denseClassifierSlugs.length > 3, 'Unified Memory must retain evidence-backed topics beyond the three-card display limit');
assert.ok(denseClassifierSlugs.includes('central-banking'));
assert.ok(denseClassifierSlugs.includes('inflation'));
const metadataTopics = classifyArticleTopics({
  title: 'A plain wire update',
  snippet: 'The report was published today.',
  candidates: [
    { raw: 'Climate', sourceField: 'rss-category', provider: 'nyt', facetHint: 'subject', order: 0 },
    { raw: 'Energy', sourceField: 'rss-category', provider: 'nyt', facetHint: 'subject', order: 1 },
    { raw: 'Environment', sourceField: 'rss-category', provider: 'nyt', facetHint: 'subject', order: 2 },
  ],
});
const metadataProjection = buildProvisionalNewsKnowledge({
  ...participantArticle,
  title: 'A plain wire update',
  contentSnippet: 'The report was published today.',
  articleTopics: metadataTopics,
});
assert.deepEqual(
  metadataProjection.classifiers.filter((item) => item.dimension === 'article_topic').map((item) => item.slug),
  ['climate', 'energy', 'environment'],
  'item-level topic evidence must survive the provisional Unified Memory path',
);
assert.ok(provisional.classifiers.some((item) => item.dimension === 'source_rating_status' && item.value === 'unrated'));
assert.equal(provisional.classifiers.some((item) => item.dimension === 'source_bias' || item.dimension === 'source_factuality'), false);
const ratedProjection = buildProvisionalNewsKnowledge({
  ...participantArticle,
  biasRating: 'center',
  factualityRating: 'high',
  sourceRatingBasis: 'registered-source',
  sourceRatingConfidence: 0.92,
});
assert.ok(ratedProjection.classifiers.some((item) => item.dimension === 'source_bias' && item.value === 'center' && item.confidence === 0.92));
assert.ok(ratedProjection.classifiers.some((item) => item.dimension === 'source_factuality' && item.value === 'high'));
assert.equal(ratedProjection.classifiers.some((item) => item.dimension === 'source_rating_status'), false);
assert.ok(provisional.entities.some((entity) => entity.name.includes('Acme Corporation')));
assert.ok(provisional.connections.every((connection) => connection.predicate === 'mentions'));
assert.ok(provisional.evidence.some((evidence) => evidence.verified));
assert.equal(provisional.causalLinks.length, 0, 'snippet intake must not invent causal findings');

const noisyHeadline = buildProvisionalNewsKnowledge({
  id: 'article-noise',
  title: 'Former CNN host says Best Team will win',
  link: 'https://example.com/noisy-headline',
  pubDate: '2026-07-13T15:00:00.000Z',
  source: 'Example Wire',
  contentSnippet: 'The claim has not yet been independently corroborated.',
  image: '',
  category: 'WORLD',
});
assert.equal(noisyHeadline.entities.some((entity) => /^(?:Former CNN|Best Team)/.test(entity.name)), false, 'headline descriptors must not become provisional identities');
const feedScopeOnly = buildProvisionalNewsKnowledge({
  ...participantArticle,
  tags: ['nigeria'],
  title: 'A plain wire update',
  contentSnippet: 'No canonical topic appears here.',
});
assert.ok(feedScopeOnly.classifiers.some((item) => item.dimension === 'feed_scope' && item.value === 'nigeria'));
assert.equal(feedScopeOnly.classifiers.some((item) => item.dimension === 'article_topic' && item.value === 'nigeria'), false);
const articleTopicClassifiers = feedScopeOnly.classifiers.filter((item) => item.dimension === 'article_topic');
assert.equal(articleTopicClassifiers.length, 0, 'unsupported articles stay unclassified rather than receiving semantic filler');

const enriched = normalizeKnowledgeExtractionPacket({
  synopsis: participantArticle.contentSnippet,
  classifiers: [],
  entities: [],
  events: [{
    localRef: 'event',
    label: participantArticle.title,
    time: participantArticle.pubDate,
    status: 'confirmed',
    description: participantArticle.contentSnippet,
    participantRefs: [],
    locationRefs: [],
    classifiers: [],
    confidence: 0.9,
    evidenceRefs: ['headline'],
  }],
  connections: [],
  causalLinks: [],
  evidence: [{ localRef: 'headline', quote: participantArticle.title, sourceField: 'title', supports: ['event'] }],
  uncertainties: [],
}, {
  kind: 'article',
  title: participantArticle.title,
  content: participantArticle.contentSnippet,
  url: participantArticle.link,
  publisher: participantArticle.source,
  publishedAt: participantArticle.pubDate,
  extractionMethod: 'reader-model-structured',
});
assert.equal(enriched.events[0]?.id, provisional.events[0]?.id, 'Reader enrichment must reuse the feed event identity');

console.log('Provisional News knowledge tests passed.');
