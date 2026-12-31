import type { Article } from '../../../../store/useNewsStore';
import type { NewsRouterLayer } from './newsCoverageLens';
import { getArticlePublisherDisplayName } from './newsPublisher';

/** What a news card says about the coverage of its story: how many publishers carry it, and a few of them with their marks. */
export type CardCoverage = { count: number; publishers: Array<{ source: string; link: string }> };
export type CardCoverageStory = CardCoverage & { ids: string[] };
const SHOWN = 5;

const site = (article: Article) => { try { return new URL(article.link || article.url || '').origin; } catch { return ''; } };
/** Only the stories that two or more publishers carry, each publisher once, counted as Coverage Lens counts them. */
export function cardCoverage(layer: Pick<NewsRouterLayer, 'clusters'>, articles: Article[]): CardCoverageStory[] {
  const byId = new Map(articles.map(article => [article.id, article]));
  return layer.clusters.flatMap(cluster => {
    const records = [...new Set(cluster.articleIds)].flatMap(id => byId.get(id) || []), publishers = new Map(records.map(article => [getArticlePublisherDisplayName(article), site(article)]));
    return publishers.size < 2 ? [] : [{ ids: records.map(article => article.id), count: publishers.size, publishers: [...publishers].slice(0, SHOWN).map(([source, link]) => ({ source, link })) }];
  });
}
