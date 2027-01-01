import { recordedNewsDate } from './recordedNewsDate';
import type { Article } from '../../../store/useNewsStore';
import { normalizeCanonicalNewsUrl } from '../../global-feed/runtime/canonical-news/canonicalNewsIdentity';

// Frequent map projections reuse article objects. A weak key does not prolong the life of any
// article, and comparing the input still handles a source that updated its URL in place.
const keys = new WeakMap<Article,{input:string;key:string}>();
function publicationKey(article:Article) {
  const raw = article.link || article.url;
  if (!raw) {
    const title = article.title?.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
    return title ? 'title:' + title : 'record:' + article.id;
  }
  const cached = keys.get(article);
  if (cached?.input === raw) return cached.key;
  // Strip tracking and fragments only. '?id=1' and '?id=2' may be completely different stories.
  const key = 'url:' + (normalizeCanonicalNewsUrl(raw) || raw.trim().split('#',1)[0]);
  keys.set(article,{input:raw,key});
  return key;
}

/** Preserve input priority. Stop before allocating or parsing the tails of other feeds. */
export function mapArticleSet(limit:number, ...sources:ReadonlyArray<readonly Article[]>): Article[] {
  return collect(limit, null, sources);
}

// A quiet regional desk can publish daily. Leave room for two editions,
// never treating an import time as the publication date.
export const LIVE_NEWS_WINDOW_MS = 48 * 3600_000;
export function livePublication(date: string | undefined | null, now: number) {
  if (!date) return false;
  const published = Date.parse(date);
  return published >= now - LIVE_NEWS_WINDOW_MS && published <= now + 10 * 60_000;
}

export function liveMapArticles(limit: number, now: number, ...sources: ReadonlyArray<readonly Article[]>) {
  return collect(limit, now, sources);
}

function collect(limit: number, now: number | null, sources: ReadonlyArray<readonly Article[]>) {
  const rows:Article[] = [], identities = new Set<string>(), publications = new Set<string>();
  if (limit < 1 || !Number.isInteger(limit)) return rows;
  for (const source of sources) for (const article of source) {
    if (article.canonicalArticleId && identities.has(article.canonicalArticleId)) continue;
    if (now !== null && !livePublication(recordedNewsDate(article.pubDate), now)) continue;
    const key = publicationKey(article);
    if (publications.has(key)) continue;
    if (article.canonicalArticleId) identities.add(article.canonicalArticleId);
    publications.add(key);
    rows.push(article);
    if (rows.length === limit) return rows;
  }
  return rows;
}

// Each sweep has its own share of the bounded pool. A full older snapshot
// must never lock out a later region or the next refresh of the same URL.
export function mergeRegionalArticles(previous: ReadonlyMap<string, Article[]>, incoming: Article[], key: string, quota: number, now: number) {
  const result = new Map(previous);
  result.set(key, liveMapArticles(quota, now, incoming, previous.get(key) ?? []));
  return result;
}
