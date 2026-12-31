import type { Article } from '../../../../store/useNewsStore';
import { buildMemoryEmbedding, type MemoryEmbedding } from '../../../unified-memory/runtime/unifiedMemoryEngine';
import { articleTopicSlugs, classifyArticleTopics, normalizeArticleTopicResult, type ArticleTopicResult } from '../canonical-news/canonicalArticleTopics';

const LRU_CAP = 2000;
export const FOR_YOU_CACHE_BYTES = 2_000_000;
export const FOR_YOU_CACHE_TTL_MS = 30 * 60_000;

type Entry = { value: MemoryEmbedding; bytes: number; expiresAt: number };
const queryEmbeddingCache = new Map<string, Entry>();
const articleEmbeddingCache = new Map<string, Entry>();
const retainedBytes = new WeakMap<Map<string, Entry>, number>();
const nextSweepAt = new WeakMap<Map<string, Entry>, number>();

function removeEntry(cache: Map<string, Entry>, key: string) {
  const entry = cache.get(key);
  if (!entry) return;
  retainedBytes.set(cache, (retainedBytes.get(cache) || 0) - entry.bytes);
  cache.delete(key);
}

const normalizedText = (values: unknown[]) => values
  .map((value) => String(value || '').toLowerCase())
  .join(' ');

const articleTopicMemo = new WeakMap<object, { key: string; result: ArticleTopicResult }>();
const semanticArticleTopics = (article: Article): ArticleTopicResult => {
  const key = `${article.title}\u0000${article.contentSnippet}`;
  const cached = articleTopicMemo.get(article as object);
  if (cached?.key === key) return cached.result;
  const result = normalizeArticleTopicResult(article.articleTopics, { title: article.title, snippet: article.contentSnippet });
  articleTopicMemo.set(article as object, { key, result });
  return result;
};

export const articleSemanticText = (article: Article) => normalizedText([
  article.title,
  article.contentSnippet,
  article.source,
  article.category,
  ...articleTopicSlugs(semanticArticleTopics(article)),
]);

const articleEmbeddingKey = (article: Article, semanticText: string) => `${article.title.toLowerCase()}|${article.link}|${semanticText}`;

const touchLru = (cache: Map<string, Entry>, key: string, value: MemoryEmbedding) => {
  const now = Date.now();
  // Include the full semantic key: long snippets previously bypassed the
  // entry-count bound. Oversized values still compute normally, without retention.
  const bytes = new TextEncoder().encode(key).byteLength
    + new TextEncoder().encode(JSON.stringify(value)).byteLength;
  removeEntry(cache, key);
  // Sweep at most once per minute, not once per article in a scoring batch.
  if (now >= (nextSweepAt.get(cache) || 0)) {
    for (const [entryKey, entry] of cache) {
      if (entry.expiresAt <= now) removeEntry(cache, entryKey);
    }
    nextSweepAt.set(cache, now + 60_000);
  }
  if (bytes > FOR_YOU_CACHE_BYTES) return value;
  cache.set(key, { value, bytes, expiresAt: now + FOR_YOU_CACHE_TTL_MS });
  retainedBytes.set(cache, (retainedBytes.get(cache) || 0) + bytes);
  while (cache.size > LRU_CAP || (retainedBytes.get(cache) || 0) > FOR_YOU_CACHE_BYTES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    removeEntry(cache, oldest);
  }
  return value;
};

const readLru = (cache: Map<string, Entry>, key: string) => {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    removeEntry(cache, key);
    return undefined;
  }
  cache.delete(key);
  cache.set(key, entry);
  return entry.value;
};

export function getCachedQueryEmbedding(queryText: string): MemoryEmbedding {
  const cached = readLru(queryEmbeddingCache, queryText);
  if (cached) return cached;
  return touchLru(queryEmbeddingCache, queryText, buildMemoryEmbedding(queryText));
}

export function getCachedArticleEmbedding(article: Article): MemoryEmbedding {
  const semanticText = articleSemanticText(article);
  const key = articleEmbeddingKey(article, semanticText);
  const cached = readLru(articleEmbeddingCache, key);
  if (cached) return cached;
  return touchLru(articleEmbeddingCache, key, buildMemoryEmbedding(semanticText));
}

export function clearForYouEmbeddingCaches() {
  queryEmbeddingCache.clear();
  articleEmbeddingCache.clear();
  retainedBytes.delete(queryEmbeddingCache);
  retainedBytes.delete(articleEmbeddingCache);
  nextSweepAt.delete(queryEmbeddingCache);
  nextSweepAt.delete(articleEmbeddingCache);
}

export function getForYouEmbeddingCacheStats() {
  const stats = (cache: Map<string, Entry>) => ({
    entries: cache.size,
    encodedBytes: [...cache.values()].reduce((sum, entry) => sum + entry.bytes, 0),
  });
  return { queries: stats(queryEmbeddingCache), articles: stats(articleEmbeddingCache) };
}
