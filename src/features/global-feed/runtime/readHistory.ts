import {protectArticles} from './protectArticle';
import {useSyncExternalStore} from 'react';
import type {Article} from '../../../store/useNewsStore';
import {readerLaunchMode,exactReaderReference} from '../../article-reader/runtime/readerLaunchIdentity';
import type {NewsReference} from '../../../shared/newsHandoff';
import {coverageBucket} from './sources-review/newsCoverageLens';
import {getArticlePublisherDisplayName} from './sources-review/newsPublisher';
import {FACTUALITY_KINDS, factualityKind, OWNERSHIP_KINDS, ownershipKind, publisherKindsByName} from './sources-review/publisherKinds';

/** Articles this viewer opened to read from Global Feed (owner, 17 Dec 2026, F-480: "a hide-read filter" and "a
 * reading-habit panel").
 *
 * Disposition: a per-viewer UI projection in this window's local storage, like the feed's day window. It is not research
 * data and not a second retained store: each entry keeps only the article's key (its id and link), its publisher's
 * readable name, that publisher's side, factuality and ownership as rated when it was read (18 Dec 2026; entries from
 * before then take the factuality and ownership the catalogue gives the publisher's name now), and the time. Bounds: at most 1,500 entries and 90
 * days; older entries drop on each write. Invalidation: none needed, because a key that matches no loaded article
 * matches nothing. Recovery: none; losing it only empties the filter and the panel. Nothing here is sent anywhere. */
export type ReadSide = 'left' | 'center' | 'right' | 'unknown';
export type ReadFactuality = (typeof FACTUALITY_KINDS)[number];
export type ReadOwnership = (typeof OWNERSHIP_KINDS)[number];
export type ReadEntry = {id: string; link: string; publisher: string; side: ReadSide; at: number; factuality?: ReadFactuality; ownership?: ReadOwnership;
  /** What a list of opened articles shows (22 Dec 2026, the overview): the newest TITLED entries keep it, so the record stays small. */
  title?: string; image?: string; pubDate?: string; newsReference?:NewsReference};

const STORAGE_KEY = 'global-feed-read-history', LIMIT = 1_500, KEEP_MS = 90 * 86_400_000, TITLED = 24;

/** Pure: the list after one more read (newest first, one entry per article, bounded by count and age). */
export function addRead(entries: ReadEntry[], entry: ReadEntry, now = entry.at): ReadEntry[] {
  const same = (item: ReadEntry) => (entry.id && item.id === entry.id) || (entry.link && item.link === entry.link);
  return [entry, ...entries.filter(item => !same(item) && now - item.at <= KEEP_MS)].slice(0, LIMIT)
    .map((item, index) => {
      if (index < TITLED || !item.title) return item;
      const {title: _title, image: _image, pubDate: _pubDate, ...rest} = item;
      return rest;
    });
}

/** Pure: has this article been opened (by id or by link)? */
export function readKeys(entries: ReadEntry[]) {
  const ids = new Set(entries.map(item => item.id).filter(Boolean)), links = new Set(entries.map(item => item.link).filter(Boolean));
  return (article: Pick<Article, 'id' | 'link'>) => Boolean((article.id && ids.has(article.id)) || (article.link && links.has(article.link)));
}

const zero = <K extends string>(kinds: readonly K[]) => Object.fromEntries(kinds.map(kind => [kind, 0])) as Record<K, number>;

/** Pure: what this viewer read in the last `days` days, by the publisher's side, factuality and ownership, and the
 * publishers read most. Each count is of articles read, not of publishers. */
export function readingHabits(entries: ReadEntry[], days = 30, now = Date.now()) {
  const recent = entries.filter(item => now - item.at <= days * 86_400_000);
  const counts: Record<ReadSide, number> = {left: 0, center: 0, right: 0, unknown: 0};
  const factuality = zero(FACTUALITY_KINDS), ownership = zero(OWNERSHIP_KINDS);
  const byPublisher = new Map<string, number>();
  const byName = new Map<string, ReturnType<typeof publisherKindsByName>>();
  const named = (publisher: string) => byName.get(publisher) ?? byName.set(publisher, publisherKindsByName(publisher)).get(publisher)!;
  for (const item of recent) {
    counts[item.side]++;
    factuality[item.factuality ?? named(item.publisher).factuality]++;
    ownership[item.ownership ?? named(item.publisher).ownership]++;
    byPublisher.set(item.publisher, (byPublisher.get(item.publisher) || 0) + 1);
  }
  const publishers = [...byPublisher].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5);
  return {total: recent.length, counts, factuality, ownership, publishers};
}

const valid = (value: unknown): value is ReadEntry => {
  const item = value as ReadEntry;
  return Boolean(item && typeof item.publisher === 'string' && typeof item.at === 'number' && (typeof item.id === 'string' || typeof item.link === 'string')
    && ['left', 'center', 'right', 'unknown'].includes(item.side));
};
/** A stored kind that is not one of today's names is dropped, so the catalogue answers for that entry instead. */
const known = (item: ReadEntry): ReadEntry => {
  const {factuality, ownership,newsReference:raw,...rest} = item;
  const reference=exactReaderReference(raw);
  return {...rest,...(reference?{newsReference:reference}:{}), ...((FACTUALITY_KINDS as readonly string[]).includes(String(factuality)) ? {factuality} : {}),
    ...((OWNERSHIP_KINDS as readonly string[]).includes(String(ownership)) ? {ownership} : {})};
};
let cache: ReadEntry[] | null = null;
const listeners = new Set<() => void>();
function load(): ReadEntry[] {
  if (cache) return cache;
  try {const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '[]'); cache = Array.isArray(parsed) ? parsed.filter(valid).slice(0, LIMIT).map(known) : [];}
  catch {cache = [];}
  return cache;
}

/** Note that the viewer opened this article to read it. */
export function recordRead(article: Pick<Article, 'id' | 'link' | 'source'> & Partial<Article>) {
  const access=readerLaunchMode(article);
  if(access.kind!=='public'&&access.kind!=='exact')return;
  protectArticles([{articleId:article.canonicalArticleId,url:article.link || article.url}]);
  const entry: ReadEntry = {id: String(article.id || ''), link: String(article.link || ''), publisher: getArticlePublisherDisplayName(article as Article), side: coverageBucket(article.biasRating), at: Date.now(),
    factuality: factualityKind(article), ownership: ownershipKind(article),
    ...(access.kind==='exact'?{newsReference:access.reference}:{}),
    ...(article.title ? {title: String(article.title).slice(0, 300)} : {}), ...(/^https?:\/\//i.test(article.image || '') ? {image: String(article.image).slice(0, 1_000)} : {}), ...(article.pubDate ? {pubDate: String(article.pubDate).slice(0, 40)} : {})};
  if (!entry.id && !entry.link) return;
  cache = addRead(load(), entry);
  try {window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cache));} catch {/* the record still applies in this window */}
  listeners.forEach(listener => listener());
}

const subscribe = (listener: () => void) => {listeners.add(listener); return () => {listeners.delete(listener);};};
/** The read list, newest first; re-renders when an article is opened. */
export function useReadHistory(): ReadEntry[] {
  return useSyncExternalStore(subscribe, load, () => []);
}
