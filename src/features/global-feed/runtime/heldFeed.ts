/** The feed list a reader is looking at (owner, 18 Dec 2026: "a way to keep scrolling on news articles/refreshing in an
 * intuitive manner"). A check for news does not move that list: new stories wait until the reader asks for them, the
 * next pages are added below, and a story already shown takes its newer picture or text in place. */
import { dayLabel, localDayKey } from '../../../shared/newsDays';

export interface FeedBatch<T> { page: number; articles: T[] }
export interface HeldFeed<T> { key: string; page: number; batches: FeedBatch<T>[] }
type Keyed = { link?: string; url?: string; id?: string; pubDate?: string };
export const feedArticleKey = (article: Keyed) => article.link || article.url || article.id || '';

/** One page after another, each story once: where a story is in two pages, the first place stays. */
export function feedBatches<T extends Keyed>(pages: readonly FeedBatch<T>[]): FeedBatch<T>[] {
  const seen = new Set<string>();
  return pages.map(({ page, articles }) => ({ page, articles: articles.filter(article => {
    const key = feedArticleKey(article);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }) })).filter((batch, index) => index === 0 || batch.articles.length > 0);
}

/** `hold` keeps the list, adds only pages that come after it, and counts the new stories of the first page as waiting.
 * `adopt` puts those waiting stories on top: the list starts again from its first page (the pages below belonged to the
 * older read). `extend` keeps the list and puts every story it lacks below it. A list for another key starts whole. */
export type HoldMode = 'adopt' | 'extend' | 'hold';
export function holdFeed<T extends Keyed>(held: HeldFeed<T> | null, key: string, incoming: readonly FeedBatch<T>[], mode: HoldMode): { held: HeldFeed<T>; waiting: T[]; renewed?: boolean } {
  const batches = feedBatches(incoming);
  const lastPage = batches.reduce((last, batch) => Math.max(last, batch.page), 0);
  const empty = !held || !held.batches.some(batch => batch.articles.length);
  if (empty || (held.key !== key && mode !== 'extend')) return { held: { key, page: lastPage, batches }, waiting: [] };
  const latest = new Map(batches.flatMap(batch => batch.articles).map(article => [feedArticleKey(article), article]));
  const shown = new Set<string>();
  let changed = false;
  const kept = held.batches.map(batch => {
    let batchChanged = false;
    const articles = batch.articles.map(article => {
      const id = feedArticleKey(article), next = latest.get(id);
      shown.add(id);
      if (!next || next === article) return article;
      batchChanged = true;
      return next;
    });
    if (!batchChanged) return batch;
    changed = true;
    return { ...batch, articles };
  });
  const missing = (articles: readonly T[]) => articles.filter(article => !shown.has(feedArticleKey(article)));
  if (mode === 'extend') {
    const more = missing(batches.flatMap(batch => batch.articles));
    return { held: { key, page: Math.max(held.page, lastPage), batches: more.length ? [...kept, { page: lastPage, articles: more }] : kept }, waiting: [] };
  }
  const waiting: T[] = [];
  let page = held.page;
  for (const batch of batches) {
    const more = missing(batch.articles);
    if (batch.page === 0) { waiting.push(...more); continue; }
    if (batch.page < held.page || !more.length) { page = Math.max(page, batch.page); continue; }
    const last = kept.at(-1)!;
    // The last page grew (its first answer was short): its extra stories go below it, never between stories already read.
    if (last.page === batch.page && last.page !== 0) kept[kept.length - 1] = { ...last, articles: [...last.articles, ...more] };
    else kept.push({ page: batch.page, articles: more });
    page = Math.max(page, batch.page);
    changed = true;
  }
  // The same publisher URL can move up when its publication time changes.
  // Respect the settled order while reading, but adopt a revised lead at the top.
  const lead = batches[0]?.articles[0];
  const earlier = lead && held.batches[0]?.articles.find(article => feedArticleKey(article) === feedArticleKey(lead));
  const revisedLead = lead && earlier && lead.pubDate && lead.pubDate !== earlier.pubDate;
  if (mode === 'adopt' && (waiting.length || revisedLead)) return { held: { key, page: 0, batches: batches.slice(0, 1) }, waiting: [], renewed: true };
  return { held: changed || page !== held.page ? { key, page, batches: kept } : held, waiting };
}

/** The days a batch covers, newest first: "Yesterday", "Today and yesterday", "Dec 17 to Dec 14". */
export function batchDays(articles: readonly { pubDate?: string }[], now = new Date()) {
  const keys = new Set(articles.map(article => localDayKey(article.pubDate)));
  const days = [...keys].filter((key): key is string => Boolean(key)).sort().reverse();
  if (!days.length) return dayLabel(null, now);
  const name = (key: string) => dayLabel(key, now);
  if (days.length === 1) return name(days[0]);
  const last = name(days.at(-1)!);
  return days.length === 2 ? `${name(days[0])} and ${last === 'Yesterday' ? 'yesterday' : last}` : `${name(days[0])} to ${last === 'Yesterday' ? 'yesterday' : last}`;
}

/** "Checked just now", "Checked 2 min ago": when the sources were last read for this list. */
export function checkedLabel(at: number | string | undefined, now = Date.now()) {
  const time = typeof at === 'number' ? at : Date.parse(at || '');
  if (!Number.isFinite(time) || time <= 0) return '';
  const minutes = Math.floor(Math.max(0, now - time) / 60_000);
  if (minutes < 1) return 'Checked just now';
  if (minutes < 60) return `Checked ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Checked ${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hours / 24);
  return `Checked ${days} ${days === 1 ? 'day' : 'days'} ago`;
}
export const newStoriesLabel = (count: number) => `${count} new ${count === 1 ? 'story' : 'stories'}`;

/** Publisher feeds sometimes put an upcoming webinar's start time in pubDate.
 * Keep the original record available to search and history, outside live reporting. */
export function livePublications<T extends {pubDate?: string}>(items: readonly T[], now = Date.now()) {
  return items.filter(item => {
    const stamp = Date.parse(item.pubDate || '');
    return !Number.isFinite(stamp) || stamp <= now;
  });
}

/** Delivery pages overlap in time. When a later page crosses a day boundary
 * backwards, regroup once by local day, preserving editorial order within days.
 * Leave already ordered pages alone so normal infinite scroll stays anchored. */
export function publicationPages<T extends {pubDate?: string}>(pages: T[][]): T[][] {
  const days = new Map<string, T[]>();
  let previous: string | undefined;
  let outOfOrder = false;
  for (const page of pages) for (const item of page) {
    const day = localDayKey(item.pubDate) || '';
    if (previous !== undefined && day > previous) outOfOrder = true;
    previous = day;
    const group = days.get(day);
    if (group) group.push(item);
    else days.set(day, [item]);
  }
  return outOfOrder ? [[...days.keys()].sort().reverse().flatMap(day => days.get(day)!)] : pages;
}
