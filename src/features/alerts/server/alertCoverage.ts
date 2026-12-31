import type Database from 'better-sqlite3';
import type { CanonicalFeedReference } from '../../../platform/memory/server/canonicalFeedReferences';
import { fromCanonicalReference } from '../../ask-ai/server/research/feedSources';
import { retainedFeedArticle } from '../../global-feed/server/retainedFeedArticle';
import type { Alert, AlertStoryLink } from '../shared/alertTypes';
import { createStoryReportIds } from './alertStory';

/** The reports of one alert for Coverage Lens (22 Dec 2026; owner: "no way to see the alerts in coverage lens"): its own
 * and the others of its story, as the Feed's articles with their publisher's rating. The articles are read in the
 * background reader. A withdrawn article is left out; a report that the store does not know (an alert older than the
 * store) keeps the title, publisher and address that the alert holds. No model, no request to a publisher. */
type Reads = { feedReferences(inputs: Array<{ id: string; url: string }>, signal?: AbortSignal): Promise<CanonicalFeedReference[]> };
export function createAlertCoverage(input: { db: () => Database.Database; reads: () => Reads }) {
  const reportIds = createStoryReportIds(input.db);
  /** `newest` reads only that many of the alert's own reports: enough for the picture at the head of an opened alert. */
  return async (alert: Alert, signal?: AbortSignal, newest?: number) => {
    const ids = newest ? alert.sources.slice(0, newest).map(source => source.articleId) : reportIds(alert), own = new Map(alert.sources.map(source => [source.articleId, source]));
    const found = ids.length ? await input.reads().feedReferences(ids.map(id => ({ id, url: '' })), signal) : [];
    const seen = new Set<string>();
    return ids.flatMap((id, index) => {
      const current = found[index], source = own.get(id);
      const article = current?.status === 'available' ? retainedFeedArticle(fromCanonicalReference(current))
        : source && current?.status !== 'withdrawn' ? { id, title: source.title, link: source.url, url: source.url, pubDate: source.publishedAt || '', source: source.publisher, contentSnippet: '', image: '' } : null;
      if (!article || seen.has(article.link || article.id)) return [];
      seen.add(article.link || article.id);
      return [article];
    });
  };
}

/** Which stories have an alert, for the mark in Coverage Lens: the alerts that were not dismissed, without the log. */
export const alertStoryLinks = (alerts: readonly Alert[]): AlertStoryLink[] => alerts
  .filter(alert => alert.kind !== 'dataset' && !(alert.first && !alert.first.publisher) && alert.tier !== 'log' && alert.state !== 'dismissed' && alert.sources.length > 0)
  .map(alert => ({ id: alert.id, title: alert.title, tier: alert.tier, reports: alert.sources.map(source => ({ articleId: source.articleId, url: source.url })) }));
