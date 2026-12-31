import {useEffect, useMemo, useState} from 'react';
import type {Article} from '../../../store/useNewsStore';
import {investigationUrlKey} from '../../../shared/investigationLensMatch';
import {readAlertStory, readStoryAlerts} from '../../alerts/runtime/alertStories';
import type {AlertStoryLink} from '../../alerts/shared/alertTypes';
import {describeStoryGroup, enrichArticleForCoverage, type CoverageCluster, type NewsRouterLayer} from '../runtime/sources-review/newsCoverageLens';

/** Alerts and Coverage Lens (owner, 22 Dec 2026: "no way to see the alerts in coverage lens"). An alert opens its whole
 * story here, every report of it as one group, and a story that has an alert says so and leads back to it. */
export type CoverageLaunch = {alertId: string; title: string; at: number};
export type AlertStory = {state: 'loading' | 'ready' | 'failed'; error: string; articles: Article[]; cluster: CoverageCluster | null; retry(): void};

/** The alert's reports as one story: newest first, with the report that gave the alert its title in front. */
export function alertStoryGroup(launch: Pick<CoverageLaunch, 'alertId' | 'title'>, found: Article[]): {articles: Article[]; cluster: CoverageCluster | null} {
  const articles = found.map(enrichArticleForCoverage).sort((a, b) => Number(b.title === launch.title) - Number(a.title === launch.title) || (Date.parse(b.pubDate) || 0) - (Date.parse(a.pubDate) || 0));
  return {articles, cluster: articles.length ? {...describeStoryGroup(`alert-${launch.alertId}`, articles), leadTitle: launch.title || articles[0].title} : null};
}

export function useAlertStory(launch: CoverageLaunch | null): AlertStory {
  const [answer, setAnswer] = useState<{key: string; articles: Article[]; error: string} | null>(null), [again, setAgain] = useState(0);
  const key = launch ? `${launch.alertId}|${launch.at}|${again}` : '';
  useEffect(() => {
    if (!launch) return;
    const controller = new AbortController();
    readAlertStory(launch.alertId, controller.signal)
      .then(value => { if (!controller.signal.aborted) setAnswer({key, articles: value.articles, error: value.articles.length ? '' : 'None of the reports of this alert is kept any more.'}); })
      .catch(error => { if (!controller.signal.aborted) setAnswer({key, articles: [], error: error instanceof Error ? error.message : 'The reports of this alert could not be read.'}); });
    return () => controller.abort();
    // The key names the launch; its object is new on every render of the window.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const mine = answer?.key === key ? answer : null;
  const group = useMemo(() => launch && mine ? alertStoryGroup(launch, mine.articles) : {articles: [], cluster: null}, [mine, launch?.alertId]);
  return {state: !mine ? 'loading' : group.cluster ? 'ready' : 'failed', error: mine?.error || '', ...group, retry: () => setAgain(value => value + 1)};
}

type Stories = {layer: NewsRouterLayer; articles: Article[]};
/** The section's stories with the alert's story in front. The feed's own group of that story joins it, from any section
 * (`pool`): an alert may stand on one report of a story that four publishers carry. */
export function withAlertStory(section: Stories, story: Pick<AlertStory, 'articles' | 'cluster'>, pool: Stories = section): Stories {
  if (!story.cluster) return section;
  const links = new Map(story.articles.flatMap(article => { const link = investigationUrlKey(article.link || article.url); return link ? [[link, article.id] as const] : []; }));
  // One report can stand in the feed under another ID: its address says that it is the same.
  const own = new Map([...pool.articles, ...section.articles].flatMap(article => { const id = links.get(investigationUrlKey(article.link || article.url) || ''); return id ? [[article.id, id] as const] : []; }));
  for (const article of story.articles) own.set(article.id, article.id);
  // The reports under the alert's own headline decide which group is its story; a group of others joins only when at least half of it is known.
  const leads = new Set(story.articles.filter((article, index) => !index || article.title === story.cluster!.leadTitle).map(article => article.id));
  const isStory = (cluster: CoverageCluster) => cluster.articleIds.some(id => leads.has(own.get(id) || '')) || cluster.articleIds.filter(id => own.has(id)).length * 2 >= cluster.articleIds.length;
  const joined = new Set(pool.layer.clusters.filter(isStory).flatMap(cluster => cluster.articleIds));
  const more = pool.articles.filter(article => joined.has(article.id) && !own.has(article.id)).map(enrichArticleForCoverage), reports = [...story.articles, ...more], inStory = new Set(reports.map(article => article.id));
  const cluster = more.length ? {...describeStoryGroup(story.cluster.id, reports), leadTitle: story.cluster.leadTitle} : story.cluster;
  return {layer: {...section.layer, clusters: [cluster, ...section.layer.clusters.filter(item => !isStory(item))]}, articles: [...reports, ...section.articles.filter(article => !inStory.has(article.id))]};
}

/** The alert of a story, by the article's own ID or its address. */
export function alertFinder(alerts: readonly AlertStoryLink[]) {
  const byReport = new Map<string, AlertStoryLink>();
  for (const alert of alerts) for (const report of alert.reports) for (const name of [report.articleId, investigationUrlKey(report.url)]) if (name && !byReport.has(name)) byReport.set(name, alert);
  return (records: readonly Article[]) => {
    if (!byReport.size) return undefined;
    for (const article of records) { const found = byReport.get(article.canonicalArticleId || article.id) || byReport.get(investigationUrlKey(article.link || article.url) || ''); if (found) return found; }
    return undefined;
  };
}

/** The alerts that stand on news reports, read when Coverage Lens opens and after an alert changed. */
export function useStoryAlerts() {
  const [alerts, setAlerts] = useState<AlertStoryLink[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => { timer = undefined; readStoryAlerts(controller.signal).then(value => { if (!controller.signal.aborted) setAlerts(Array.isArray(value?.alerts) ? value.alerts : []); }).catch(() => undefined); };
    const changed = () => { timer ??= setTimeout(read, 1500); };
    read();
    window.addEventListener('gods-eye:alerts-changed', changed);
    return () => { controller.abort(); clearTimeout(timer); window.removeEventListener('gods-eye:alerts-changed', changed); };
  }, []);
  return useMemo(() => alertFinder(alerts), [alerts]);
}
