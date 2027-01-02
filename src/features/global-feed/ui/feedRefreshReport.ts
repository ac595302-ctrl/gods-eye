import type { Article } from '../../../store/useNewsStore';
import { applyDayWindow, type DayWindow } from '../../../shared/newsDays';
import { globalFeedWireArticleKey } from '../runtime/for-you/globalFeedWire';
import { publicationTime } from '../shared/publicationFreshness';

const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
const plural = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`;

function latestPublication(articles: readonly Article[], now: number) {
  const latest = articles.reduce((time, article) => Math.max(time, publicationTime(article, now)), 0);
  if (!latest) return 'Publication times unavailable';
  const minutes = Math.floor((now - latest) / 60_000);
  if (minutes < 1) return 'Latest published under a minute ago';
  if (minutes < 60) return `Latest published ${minutes} min ago`;
  if (minutes < 1440) return `Latest published ${Math.floor(minutes / 60)} h ago`;
  return `Latest published ${plural(Math.floor(minutes / 1440), 'day', 'days')} ago`;
}

/** A publisher check compares two first pages. It cannot establish that nothing
 * happened elsewhere, or how many stories match a separate personalized mix. */
export function describeFeedRefresh(previous: readonly Article[], next: readonly Article[], refresh: unknown, days: DayWindow, now = new Date()) {
  const known = new Map(previous.map(article => [globalFeedWireArticleKey(article), article]));
  const current = new Map(next.filter(article => !(Date.parse(article.pubDate || '') > now.getTime()))
    .map(article => [globalFeedWireArticleKey(article), article]));
  const added: Article[] = [];
  let revisions = 0;
  for (const [key, article] of current) {
    const old = known.get(key);
    if (!old) added.push(article);
    else if (article.title !== old.title || article.contentSnippet !== old.contentSnippet
      || publicationTime(article, now.getTime()) !== publicationTime(old, now.getTime())) revisions++;
  }
  const hidden = applyDayWindow(added, article => article.pubDate, days, now).hidden;
  const report = refresh && typeof refresh === 'object' ? refresh as Record<string, unknown> : null;
  const read = count(report?.sourcesRead), reused = count(report?.readsReused), failed = count(report?.sourcesFailed);
  const parts: string[] = [];
  if (added.length) parts.push(plural(added.length, 'new story', 'new stories'));
  if (revisions) parts.push(plural(revisions, 'updated story', 'updated stories'));
  if (!parts.length) {
    parts.push(!current.size ? 'No reports returned' : read === 0 && reused ? 'Recent results reused' : 'First page unchanged');
    if (current.size) parts.push(latestPublication([...current.values()], now.getTime()));
  }
  if (hidden) parts.push(`${hidden} older than the Published window`);
  if (read === null) parts.push('Source counts unavailable');
  else {
    if (read || !reused) parts.push(`${plural(read, 'source', 'sources')} read now`);
    if (reused) parts.push(`${reused} read in the last minute`);
  }
  if (failed) parts.push(`${failed} not answering`);
  return parts.join(' · ');
}
