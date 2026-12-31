import type { Article } from '../../../store/useNewsStore';
import { applyDayWindow, type DayWindow } from '../../../shared/newsDays';

const identity = (article: Article) => article.link || article.url || article.id;
const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
const plural = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`;

/**
 * What a Refresh actually did, in one line (owner, 26 Nov 2026: "it says feed refreshed, and it's not refreshed").
 * New stories are counted against the page shown before the refresh. Stories outside the Published window are named,
 * because they arrived but are not on screen. `refresh` is the server's report: sources read now, reads under a minute
 * old that were reused, and sources that did not answer.
 */
export function describeFeedRefresh(previous: readonly Article[], next: readonly Article[], refresh: unknown, days: DayWindow, now = new Date()) {
  const known = new Set(previous.map(identity));
  const added = next.filter(article => !known.has(identity(article)));
  const hidden = applyDayWindow(added, article => article.pubDate, days, now).hidden;
  const parts = [added.length ? `${plural(added.length, 'new story', 'new stories')}` : 'No new stories since the last read'];
  if (hidden) parts.push(`${hidden} older than the Published window`);
  const report = refresh && typeof refresh === 'object' ? refresh as Record<string, unknown> : null;
  const read = count(report?.sourcesRead), reused = count(report?.readsReused), failed = count(report?.sourcesFailed);
  if (read === null) parts.push('Sources checked');
  else {
    parts.push(`${plural(read, 'source', 'sources')} read now`);
    if (reused) parts.push(`${reused} read in the last minute`);
  }
  if (failed) parts.push(`${failed} not answering`);
  return parts.join(' · ');
}
