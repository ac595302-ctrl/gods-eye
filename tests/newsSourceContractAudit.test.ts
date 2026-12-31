import assert from 'node:assert/strict';
import { classifyArticleAccess, representativeNewsSources } from '../src/features/global-feed/server/ingestion/sources/newsSourceContractAudit';
import type { UnifiedNewsSource } from '../src/features/global-feed/server/ingestion/unifiedNewsService';

assert.equal(classifyArticleAccess(200, '<article>' + 'Readable reporting. '.repeat(30) + '</article>'), 'open');
assert.equal(classifyArticleAccess(200, '<main>Subscribe to continue reading</main>'), 'metered-or-paywalled');
assert.equal(classifyArticleAccess(200, '<main>Sign in to read this article</main>'), 'login-required');
assert.equal(classifyArticleAccess(403, '<html>Access denied</html>'), 'bot-challenged');
assert.equal(classifyArticleAccess(503, '<html>Unavailable</html>'), 'unavailable');

const sources: UnifiedNewsSource[] = [
  { id: 'world-direct', name: 'World', url: 'https://example.com/rss', topics: ['WORLD'], tags: ['direct-rss', 'feed-media'] },
  { id: 'world-google', name: 'World Search', url: 'https://news.google.com/rss/search?q=world', topics: ['WORLD'], tags: ['google-news-fallback'] },
  { id: 'sports-direct', name: 'Sports', url: 'https://sports.example.com/rss', topics: ['SPORTS'], tags: ['direct-rss', 'article-media-enrichment'] },
];
const representative = representativeNewsSources(sources);
assert.deepEqual(new Set(representative.map((source) => source.id)), new Set(['world-direct', 'world-google', 'sports-direct']));

console.log('News source contract audit tests passed.');
