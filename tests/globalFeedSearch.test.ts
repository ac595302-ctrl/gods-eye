import assert from 'node:assert/strict';
import { isGoogleNewsDiscoveryArticleUrl } from '../src/features/global-feed/server/ingestion/unifiedNewsService';
import { buildGlobalForYouFeed, semanticArticleAffinity } from '../src/features/global-feed/runtime/for-you/forYouFeed';
import { buildMemoryEmbedding } from '../src/features/unified-memory/runtime/unifiedMemoryEngine';
import { clearForYouEmbeddingCaches, getCachedArticleEmbedding, getCachedQueryEmbedding, articleSemanticText } from '../src/features/global-feed/runtime/for-you/forYouEmbeddingCache';

assert.equal(
  isGoogleNewsDiscoveryArticleUrl('https://news.google.com/rss/articles/example-id'),
  true,
  'Google News RSS article URLs must retain their RSS headline metadata',
);
assert.equal(
  isGoogleNewsDiscoveryArticleUrl('https://news.google.com/articles/example-id'),
  true,
  'Google News article URLs must retain their RSS headline metadata',
);
assert.equal(
  isGoogleNewsDiscoveryArticleUrl('https://www.theverge.com/ai/example-story'),
  false,
  'Publisher pages should continue through normal metadata enrichment',
);
assert.equal(
  isGoogleNewsDiscoveryArticleUrl('not a URL'),
  false,
  'Malformed URLs are not Google News articles',
);

const cyberAffinity = semanticArticleAffinity({
  id: 'cyber-1',
  title: 'Open-source pentest assistant verifies CVE findings with safe replay',
  link: 'https://example.com/cyber',
  pubDate: new Date().toISOString(),
  source: 'Security Lab',
  contentSnippet: 'The tool maps findings to MITRE ATT&CK, OWASP, and CIS benchmarks before reporting.',
  image: '',
  category: 'CYBERSECURITY',
  tags: ['security', 'cve', 'mitre'],
}, 'cybersecurity vulnerability verification mitre owasp');
const sportsAffinity = semanticArticleAffinity({
  id: 'sports-1',
  title: 'Local club wins friendly match',
  link: 'https://example.com/sports',
  pubDate: new Date().toISOString(),
  source: 'Sports Desk',
  contentSnippet: 'A late goal sealed the match.',
  image: '',
  category: 'SPORTS',
  tags: ['soccer'],
}, 'cybersecurity vulnerability verification mitre owasp');
assert.ok(cyberAffinity > sportsAffinity, 'semantic feed affinity should prefer conceptually matching cyber articles');

const semanticOnlyFeed = buildGlobalForYouFeed([
  {
    id: 'semantic-cyber-1',
    title: 'Maintainer advisory confirms candidate finding with reproducible proof',
    link: 'https://example.com/advisory',
    pubDate: new Date().toISOString(),
    source: 'Security Lab',
    contentSnippet: 'The report maps the issue to ATT&CK technique language and validates affected versions before publication.',
    image: '',
    category: 'research',
    tags: ['advisory', 'att&ck', 'reproducible'],
    language: 'en',
  },
], {
  topics: ['CYBERSECURITY'],
  regions: [],
  languages: ['en'],
  keywords: [],
}, 4);
assert.equal(semanticOnlyFeed.length, 1, 'semantic topic matching should admit relevant articles even when regex labels are sparse');

const unrelatedSemanticFeed = buildGlobalForYouFeed([
  {
    id: 'semantic-sports-1',
    title: 'Club captain scores twice in late friendly',
    link: 'https://example.com/sports',
    pubDate: new Date().toISOString(),
    source: 'Sports Desk',
    contentSnippet: 'The match report covers substitutions, possession, and the final whistle.',
    image: '',
    category: 'sports',
    tags: ['soccer', 'friendly'],
    language: 'en',
  },
], {
  topics: ['CYBERSECURITY'],
  regions: [],
  languages: ['en'],
  keywords: [],
}, 4);
assert.equal(unrelatedSemanticFeed.length, 0, 'semantic topic matching should not admit unrelated low-affinity articles');

const cacheEquivalenceArticle = {
  id: 'cache-equiv-1',
  title: 'Open-source pentest assistant verifies CVE findings with safe replay',
  link: 'https://example.com/cache-equiv',
  pubDate: new Date().toISOString(),
  source: 'Security Lab',
  contentSnippet: 'The tool maps findings to MITRE ATT&CK, OWASP, and CIS benchmarks before reporting.',
  image: '',
  category: 'CYBERSECURITY',
  tags: ['security', 'cve', 'mitre'],
};
const cacheQuery = 'cybersecurity vulnerability verification mitre owasp';
clearForYouEmbeddingCaches();
const directAffinity = semanticArticleAffinity(
  cacheEquivalenceArticle,
  cacheQuery,
  {
    query: buildMemoryEmbedding(cacheQuery),
    article: buildMemoryEmbedding(articleSemanticText(cacheEquivalenceArticle)),
  },
);
const cachedAffinity = semanticArticleAffinity(cacheEquivalenceArticle, cacheQuery);
assert.equal(
  cachedAffinity,
  directAffinity,
  'cached embeddings should produce the same semantic affinity as direct computation',
);
assert.equal(
  getCachedQueryEmbedding(cacheQuery).values.length,
  buildMemoryEmbedding(cacheQuery).values.length,
  'query embedding cache should return full-dimension vectors',
);
assert.equal(
  getCachedArticleEmbedding(cacheEquivalenceArticle).values.length,
  buildMemoryEmbedding(cacheEquivalenceArticle.title).values.length,
  'article embedding cache should return full-dimension vectors',
);

console.log('Global Feed search regression tests passed.');
