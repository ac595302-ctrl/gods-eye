import type { Article } from '../../../../store/useNewsStore';
import { normalizeCanonicalNewsUrl } from '../canonical-news/canonicalNewsIdentity';

const normalizedText = (value: unknown) => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

export function globalFeedWireArticleKey(article: Article) {
  const raw = (article.link || article.url || '').trim();
  const url = normalizeCanonicalNewsUrl(raw) || raw.split('#', 1)[0];
  if (url) return `url:${url}`;
  if (article.canonicalArticleId) return `article:${article.canonicalArticleId}`;
  return `headline:${normalizedText(article.source)}:${normalizedText(article.title)}`;
}

export function globalFeedWireTimestamp(article: Article, now = Date.now()) {
  const timestamp = Date.parse(String(article.pubDate || ''));
  return Number.isFinite(timestamp) && timestamp <= now ? timestamp : 0;
}

/** Recent canonical editions have priority over stale copies, including URL
 * wrappers that use the same canonical ID. The topic filter applies to the
 * current edition so an old headline cannot reenter the topic using stale text. */
export function mergeLiveWireArticles(current: readonly Article[], recent: readonly Article[], eligible: readonly Article[]) {
  const ids = new Set(recent.flatMap(article => article.canonicalArticleId || []));
  const urls = new Set(recent.map(globalFeedWireArticleKey));
  return buildGlobalFeedWireArticles([...eligible, ...current.filter(article =>
    (!article.canonicalArticleId || !ids.has(article.canonicalArticleId)) && !urls.has(globalFeedWireArticleKey(article)))]);
}

/** Deduplicate and order the loaded pool before paging. No fetching or persistence. */
export function buildGlobalFeedWireArticles(articles: readonly Article[], limit?: number) {
  const now = Date.now();
  // Dates are parsed once per report, including undated and future reports.
  const times = new Map(articles.map(article=>[article,globalFeedWireTimestamp(article,now)] as const));
  const ordered = [...articles].sort((left, right) => (
    Number(Boolean(right.canonicalArticleId)) - Number(Boolean(left.canonicalArticleId))
    || times.get(right)! - times.get(left)!
    || normalizedText(left.source).localeCompare(normalizedText(right.source))
    || normalizedText(left.title).localeCompare(normalizedText(right.title))
  ));
  const canonicalIds = new Set<string>(), urls = new Set<string>();
  const unique = ordered.filter(article => {
    const key = globalFeedWireArticleKey(article);
    const duplicate = urls.has(key) || (article.canonicalArticleId && canonicalIds.has(article.canonicalArticleId));
    if (article.canonicalArticleId) canonicalIds.add(article.canonicalArticleId);
    urls.add(key);
    return !duplicate;
  }).sort((left, right) => times.get(right)! - times.get(left)!);
  return limit === undefined ? unique : unique.slice(0, Math.max(1, Math.min(Number(limit || 300), 1_000)));
}
