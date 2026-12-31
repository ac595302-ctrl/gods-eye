import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  admitUnifiedNewsArticles,
  unifiedArticleToCanonicalObservation,
} from '../src/features/global-feed/server/canonical/canonicalNewsBridge';
import { ARTICLE_TOPIC_VERSION, classifyArticleTopics, isCurrentArticleTopicResult } from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';
import type { UnifiedNewsArticle } from '../src/features/global-feed/server/ingestion/unifiedNewsService';

const article = (id: string, overrides: Partial<UnifiedNewsArticle> = {}): UnifiedNewsArticle => ({
  id,
  title: `Title ${id}`,
  link: `https://example.com/${id}?utm_source=test`,
  url: `https://example.com/${id}?utm_source=test`,
  pubDate: '2026-07-28T00:00:00.000Z',
  source: 'Example News',
  sourceId: 'example-news',
  contentSnippet: `Summary ${id}`,
  image: '',
  category: 'world',
  tags: ['world', 'test'],
  provider: 'rss',
  coverageClusterId: 'story-one',
  ...overrides,
});

const calls: any[] = [];
const writer = {
  ingestCanonicalNewsObservation(input: any) {
    calls.push(input);
    if (input.externalId === 'bad') throw new Error('database unavailable');
    const suffix = input.externalId;
    return {
      observation: { id: `obs-${suffix}` },
      article: { id: `article-${suffix}` },
      revision: { id: `revision-${suffix}` },
      story: { id: `story-${suffix}` },
      projection: { id: `projection-${suffix}`, status: 'pending' },
      created: { observation: true, article: true, revision: true, story: true, projection: true },
    } as any;
  },
};

const mapped = unifiedArticleToCanonicalObservation(article('one'), 'WORLD');
assert.equal(mapped.producerId, 'unified-news:example-news');
assert.equal(mapped.storyKey, 'story-one');
assert.equal(mapped.metadata?.origin, 'unified-news-service');
assert.equal(mapped.metadata?.sourceRatingScope, 'source');
const mappedTopics = mapped.metadata?.articleTopics;
assert.equal(isCurrentArticleTopicResult(mappedTopics), true);
if (!isCurrentArticleTopicResult(mappedTopics)) {
  throw new Error('canonical fan-in must persist a current article topic result');
}
assert.equal(mappedTopics.version, ARTICLE_TOPIC_VERSION);
assert.equal(mapped.topic, 'WORLD');
assert.equal(unifiedArticleToCanonicalObservation(article('stock', {
  image: 'https://images.unsplash.com/photo-1518770660439-4636190af475?q=80&w=900',
}), 'WORLD').imageUrl, null, 'app-owned stock cannot be admitted as article evidence');

const trustedCandidate = { raw: 'Iran', sourceField: 'rss-category' as const, provider: 'nyt-world', vocabularyCode: 'glocations', facetHint: 'place' as const };
const mappedProviderTopics = unifiedArticleToCanonicalObservation(article('provider', {
  sourceId: 'nyt-world',
  articleTopicCandidates: [trustedCandidate],
  articleTopics: classifyArticleTopics({ title: 'Forged client topic', candidates: [{ ...trustedCandidate, raw: 'Yemen' }] }),
}), 'WORLD');
assert.deepEqual(mappedProviderTopics.metadata?.articleTopicCandidates, [{ ...trustedCandidate, normalized: 'iran' }]);
assert.ok(isCurrentArticleTopicResult(mappedProviderTopics.metadata?.articleTopics));
assert.deepEqual((mappedProviderTopics.metadata?.articleTopics as ReturnType<typeof classifyArticleTopics>).assignments.map((assignment) => assignment.slug), ['iran']);
assert.equal(mappedProviderTopics.sourceRevisionKey, (mappedProviderTopics.metadata?.articleTopics as ReturnType<typeof classifyArticleTopics>).inputRevisionDigest);

const strippedUnregisteredCandidate = unifiedArticleToCanonicalObservation(article('unregistered', {
  articleTopicCandidates: [{ ...trustedCandidate, provider: 'example-news' }],
}), 'WORLD');
assert.deepEqual(strippedUnregisteredCandidate.metadata?.articleTopicCandidates, []);
assert.deepEqual((strippedUnregisteredCandidate.metadata?.articleTopics as ReturnType<typeof classifyArticleTopics>).assignments, []);

const junk = unifiedArticleToCanonicalObservation(article('junk', {
  coverageClusterId: 'site:hawaiipublicradio.org hawaii wildfire',
  category: 'site:opensecrets.org lobbying',
}), 'site:opensecrets.org hawaii');
assert.equal(junk.topic, null);
assert.equal(junk.storyKey, null);

const result = admitUnifiedNewsArticles(
  [article('one'), article('bad'), article('skipped')],
  { topic: 'WORLD', limit: 2, writer },
);
assert.equal(result.diagnostics.attempted, 2);
assert.equal(result.diagnostics.created, 1);
assert.equal(result.diagnostics.reused, 0);
assert.equal(result.diagnostics.projectionPending, 1);
assert.equal(result.diagnostics.failed, 1);
assert.equal(result.diagnostics.skipped, 1);
assert.equal(result.articles[0].canonicalArticleId, 'article-one');
assert.equal(result.articles[0].canonicalProjectionStatus, 'pending');
assert.equal(result.articles[1].canonicalArticleId, undefined);
assert.equal(result.articles[2].canonicalArticleId, undefined);
assert.equal(calls.length, 2);
assert.match(result.diagnostics.errors[0].message, /database unavailable/);

const admittedKeys = new Set<string>();
const idempotentWriter = {
  ingestCanonicalNewsObservation(input: any) {
    const key = String(input.externalId || input.url || input.title);
    const reused = admittedKeys.has(key);
    admittedKeys.add(key);
    return {
      observation: { id: `obs-${key}` },
      article: { id: `article-${key}` },
      revision: { id: `revision-${key}`, imageUrl: null },
      story: { id: `story-${key}` },
      projection: { id: `projection-${key}`, status: 'pending' },
      created: { observation: !reused, article: !reused, revision: !reused, story: !reused, projection: !reused },
    } as any;
  },
};
const admissionBatch = admitUnifiedNewsArticles(
  [article('same'), article('same')],
  { topic: 'WORLD', writer: idempotentWriter },
);
assert.equal(admissionBatch.diagnostics.created, 1, 'first explicit admission should report creation');
assert.equal(admissionBatch.diagnostics.reused, 1, 'replayed explicit admission should report reuse');
assert.equal(admissionBatch.diagnostics.projectionPending, 2);

const service = fs.readFileSync('src/features/global-feed/server/ingestion/unifiedNewsService.ts', 'utf8');
assert.doesNotMatch(service, /admitUnifiedNewsArticle|ingestCanonicalNewsObservation/,
  'paged, standard, and search read paths must not enter the canonical news spine');
assert.doesNotMatch(service, /ingestWorldMemory|upsertWorldMemory/,
  'canonical news admission must not bypass the reviewed Unified Memory promotion boundary');

console.log('Canonical news feed fan-in tests passed.');
