import type { StudioReport } from '../contracts/report';
import {
  articleKey, mapArticleResult, mapArticleRecords, MAP_ARTICLE_CHANGED, MAP_ARTICLE_ROUTE,
  type MapArticle, type MapArticleRecord,
} from '../contracts/reportArticles';
import { publicSituationUrl } from '../../world-map/contracts/situationFilter';
import { recordedNewsDate, newsPointRecordedDate } from '../../world-map/runtime/recordedNewsDate';

type ArticleSource = { canonicalArticleId?: string; canonicalRevisionId?: string };
type Report = Pick<StudioReport, 'mapEvidence' | 'citations'>;
const line = (text: string) => text.replace(/\s+/g, ' ').trim();
export const articleReference = (source: ArticleSource) =>
  source.canonicalArticleId && source.canonicalRevisionId
    ? { articleId: source.canonicalArticleId, revisionId: source.canonicalRevisionId } : undefined;

// Old records may have only one ID or an article ID embedded in the original
// marker ID. Those are incomplete references, never an ordinary operator link.
export const hasArticleIdentity = (source: ArticleSource, id: string) =>
  !!(source.canonicalArticleId || source.canonicalRevisionId || /(?:^|[-:])news_(?:article|revision)_/i.test(id));

/** A single bounded lookup per snapshot. No publisher request, polling or
 * "latest" fallback. An empty answer and a failed lookup are different. */
export async function currentMapArticles(input: readonly ArticleSource[], signal: AbortSignal) {
  signal.throwIfAborted();
  const wanted = new Map<string, MapArticleRecord>();
  for (const source of input) {
    const ref = articleReference(source);
    if (ref) wanted.set(articleKey(ref), ref);
  }
  const found = new Map<string, MapArticle>();
  if (wanted.size) {
    const records = mapArticleRecords.parse([...wanted.values()]);
    const failed = 'The article check did not finish. Try again before using this report.';
    const response = await fetch(MAP_ARTICLE_ROUTE, {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ records }),
    });
    if (!response.ok) throw Error(failed);
    const result = mapArticleResult.safeParse(await response.json());
    if (!result.success) throw Error(failed);
    for (const item of result.data.items) {
      const key = articleKey(item);
      if (!wanted.has(key) || found.has(key)) throw Error(failed);
      if (item.url && !publicSituationUrl(item.url)) continue;
      found.set(key, item);
    }
  }
  signal.throwIfAborted();
  return (source: ArticleSource, title: string) => {
    const ref = articleReference(source), item = ref && found.get(articleKey(ref));
    return item && line(item.title) === line(title) ? item : undefined;
  };
}

export function articlePublication(item: MapArticle, at: number) {
  const recordDate = recordedNewsDate(item.publishedAt);
  return {
    url: publicSituationUrl(item.url),
    author: line(item.publisher) || undefined,
    date: newsPointRecordedDate({ recordDate, timestamp: NaN }, at) || undefined,
  };
}

export function mapArticleReferences(report: Report) {
  return report.mapEvidence?.articles.map(source => {
    const reference = articleReference(source);
    if (!reference || reference.articleId !== source.remoteId) throw Error(MAP_ARTICLE_CHANGED);
    return reference;
  });
}

/** A historical document can be read as saved. Bringing its sources forward,
 * including rendering the operator's card, requires current public evidence. */
export async function requireReportArticles(report: Report, signal: AbortSignal) {
  const evidence = report.mapEvidence;
  if (!evidence) return;
  const { articles, card } = evidence, ids = new Set(articles.map(row => row.citationId));
  if (ids.size !== articles.length || report.citations.some(item => item.provider === 'news' &&
    hasArticleIdentity({}, item.remoteId) && !ids.has(item.id))) throw Error(MAP_ARTICLE_CHANGED);
  if (!articles.length) return;
  const current = await currentMapArticles(articles, signal);
  for (const item of articles) {
    const source = report.citations.find(row => row.id === item.citationId);
    if (!source || source.provider !== 'news' || source.remoteId !== item.canonicalArticleId || item.remoteId !== source.remoteId)
      throw Error(MAP_ARTICLE_CHANGED);
    const match = current(item, source.title);
    if (!match) throw Error(MAP_ARTICLE_CHANGED);
    const expected = articlePublication(match, card?.at ?? Date.now());
    if (expected.url !== source.url || expected.author !== source.author || expected.date !== source.date)
      throw Error(MAP_ARTICLE_CHANGED);
  }
}
