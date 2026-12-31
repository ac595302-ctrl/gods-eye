import assert from 'node:assert/strict';
import { buildReaderArticle, dedupeNewsArticles, getArticleUrl, isReadableArticle } from '../src/features/stock-desk/ui/lib/newsReader';
import { checkedReaderLaunch, readerLaunchMode } from '../src/features/article-reader/runtime/readerLaunchIdentity';
import type { ResolvedNewsReference } from '../src/shared/newsHandoff';

const unique = dedupeNewsArticles([
  { id: 1, headline: 'Markets rally on policy update', url: 'https://example.com/story?utm_source=feed', source: 'Wire A' },
  { id: 2, headline: 'Markets rally on policy update', url: 'https://example.com/story#top', source: 'Wire A duplicate' },
  { id: 3, headline: '  Markets rally on policy update!  ', source: 'Wire B' },
  { id: 4, headline: 'A distinct catalyst', url: 'https://example.com/other/', source: 'Wire C' },
]);

assert.equal(unique.length, 2, 'canonical URL/headline duplicates should collapse to one article');
assert.equal(unique[0]?.id, 1, 'dedupe should retain the first and freshest-ranked item');
assert.equal(unique[1]?.id, 4, 'distinct stories should remain visible');

assert.equal(getArticleUrl({ link: ' https://example.com/read ' }), 'https://example.com/read');
assert.equal(isReadableArticle({ url: '#' }), false);
assert.equal(isReadableArticle({ url: 'https://example.com/read' }), true);

const readerArticle = buildReaderArticle({
  id: 10,
  title: 'Readable catalyst',
  description: 'Source-grounded context.',
  link: 'https://example.com/read',
  pubDate: '2026-07-13T00:00:00.000Z',
  source: 'Example Wire',
});

assert.equal(readerArticle.title, 'Readable catalyst');
assert.equal(readerArticle.link, 'https://example.com/read');
assert.equal(readerArticle.contentSnippet, 'Source-grounded context.');
assert.deepEqual(readerLaunchMode(readerArticle), { kind: 'public', url: 'https://example.com/read' });

const objectId = 'wmobj_123456789012345678901234';
const articleId = 'news_article_123456789012345678901234';
const revisionId = 'news_revision_123456789012345678901234';
const url = 'https://example.test/market?edition=1';
const sourceId = 'wm_news_synthetic';
const memory = { objectId, canonicalArticleId: articleId, canonicalRevisionId: revisionId, sourceId };
const launch = buildReaderArticle({ id: 10, headline: 'Synthetic report', url, summary: 'Stale preview', memory });
assert.deepEqual(readerLaunchMode(launch), { kind: 'exact', reference: { articleId, revisionId }, objectId, sourceId, url, readOnly: false });
assert.equal(launch.id, articleId);
const checked = {
  objectId, reference: { articleId, revisionId },
  article: { id: articleId, title: 'Checked report', link: url, source: 'Wire', contentSnippet: 'Checked preview', canonicalArticleId: articleId, canonicalRevisionId: revisionId },
  readerSource: { id: sourceId, expiresAt: null },
  parentPin: { objectId, revision: 1, sources: [{ sourceId, version: 'pinned' }] },
} as ResolvedNewsReference;
assert.equal(checkedReaderLaunch(launch, checked)?.contentSnippet, 'Checked preview');
assert.equal(checkedReaderLaunch(launch, { ...checked, reference: { articleId, revisionId: 'new-revision' } }), null);
assert.equal(checkedReaderLaunch(launch, { ...checked, objectId: 'different-object' }), null);
assert.equal(checkedReaderLaunch(launch, { ...checked, article: { ...checked.article, link: url.replace('=1', '=2') } }), null);
assert.equal(checkedReaderLaunch(launch, { ...checked, readerSource: { id: 'different-source', expiresAt: null } }), null);
assert.equal(readerLaunchMode(buildReaderArticle({ url, memory: { objectId, canonicalArticleId: articleId } })).kind, 'invalid');
assert.equal(readerLaunchMode(buildReaderArticle({ url, memory: { ...memory, objectId: '' } })).kind, 'invalid');
const legacy = buildReaderArticle({ url, memory: { objectId, sourceId, sourceHash: 'a'.repeat(64), recordRevision: 7 } });
assert.deepEqual(readerLaunchMode(legacy), { kind: 'retained', url, locator: { recordId: objectId, sourceId, sourceHash: 'a'.repeat(64), recordRevision: 7 } });

console.log('alco news reader tests passed');
