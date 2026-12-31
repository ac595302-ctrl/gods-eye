/** The article place request World Map sends to the server (4 Dec 2026, news program pass 2).
 *
 * Places are decided on the server, by the same deterministic resolver that stores a place on each retained News
 * revision. World Map no longer loads the city catalogue or geolocates feeds in the page: it asks for the places of the
 * articles it shows. A retained revision answers with its stored place; other articles are resolved from the text sent.
 * Publisher location and web address are not sent: they are never the event location. */

export const ARTICLE_PLACE_REQUEST_LIMIT = 250;
export const ARTICLE_PLACE_FIELD_LIMITS = { key: 512, title: 1_000, summary: 4_000, content: 8_000, source: 240, category: 120, tag: 120, tags: 24 } as const;

export interface ArticlePlaceRequestItem {
  /** Client key for the answer: the revision ID, else the article's web address or ID. */
  key: string;
  /** A retained revision answers with its stored place when no newer local text is sent. */
  revisionId?: string;
  title: string;
  summary?: string;
  /** Reader text held in this window: newer evidence than the retained revision. */
  content?: string;
  source?: string;
  category?: string;
  tags?: string[];
}

const clip = (value: unknown, max: number) => typeof value === 'string' ? value.slice(0, max) : undefined;

/** Bounds an item before it crosses to the server; the server checks the same limits. */
export function boundArticlePlaceItem(item: ArticlePlaceRequestItem): ArticlePlaceRequestItem {
  const limits = ARTICLE_PLACE_FIELD_LIMITS;
  const tags = Array.isArray(item.tags) ? item.tags.filter(tag => typeof tag === 'string' && tag.length <= limits.tag).slice(0, limits.tags) : undefined;
  return {
    key: item.key.slice(0, limits.key),
    ...(item.revisionId && /^[A-Za-z0-9_:.-]{4,160}$/.test(item.revisionId) ? { revisionId: item.revisionId } : {}),
    title: item.title.slice(0, limits.title),
    ...(item.summary ? { summary: clip(item.summary, limits.summary) } : {}),
    ...(item.content ? { content: clip(item.content, limits.content) } : {}),
    ...(item.source ? { source: clip(item.source, limits.source) } : {}),
    ...(item.category ? { category: clip(item.category, limits.category) } : {}),
    ...(tags?.length ? { tags } : {}),
  };
}

/** Same text gives the same answer: the client and server caches use this fingerprint. */
export function articlePlaceItemFingerprint(item: ArticlePlaceRequestItem) {
  // An edition can correct one place halfway through an otherwise identical
  // article. Use the exact, already-bounded evidence, including tag boundaries.
  return JSON.stringify([item.key, item.revisionId, item.title, item.summary, item.source, item.category, item.tags, item.content]);
}

/** The answer key for an article: its retained revision, else its web address, ID or title. */
export function articlePlaceKey(article: { canonicalRevisionId?: string; link?: string; url?: string; id?: string | number; title?: string }) {
  const value = article.canonicalRevisionId ? `revision:${article.canonicalRevisionId}` : article.link || article.url ? `url:${article.link || article.url}` : article.id !== undefined && article.id !== '' ? `id:${article.id}` : `title:${article.title || ''}`;
  return value.slice(0, ARTICLE_PLACE_FIELD_LIMITS.key);
}
