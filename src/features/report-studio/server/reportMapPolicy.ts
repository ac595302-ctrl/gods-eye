
import type { AlertSourceRead } from '../../alerts/server/alertPlaces';
import { articleKey, mapArticleResult, MAP_ARTICLE_CHANGED, type MapArticleRecord, type MapArticle } from '../contracts/reportArticles';
import type { MemoryRecord } from '../../../platform/memory/server/recordDetail';
import { requireMapParents, type AuthorizeReport } from '../runtime/reportActions';

export type ReadMapArticles = (records: MapArticleRecord[]) => MapArticle[];

/** Reuse the same host-owned public origin check as situation alerts. The
 * input supplies no publisher text, URL or policy. Do not return summaries. */
export function mapArticleReader(read: AlertSourceRead): ReadMapArticles {
  return records => {
    const wanted = new Map(records.map(item => [articleKey(item), item]));
    if (!wanted.size) return [];
    const available = read([...wanted.values()].map(item => ({ ...item, title: '', publisher: '', summary: '', url: '', topic: null, publishedAt: null })));
    const items = available.flatMap(({ articleId, revisionId, title, url, publisher, publishedAt }) =>
      wanted.delete(articleKey({ articleId, revisionId })) && title.length <= 1000 && publisher.length <= 500
        ? [{ articleId, revisionId, title, url, publisher, publishedAt }] : []);
    return mapArticleResult.parse({ items }).items;
  };
}

/** Use the existing off-thread canonical reader, never a client-supplied
 * policy, URL, object projection or unpinned latest report. */
export function reportMapPolicy(read: (id: string, signal: AbortSignal) => Promise<MemoryRecord | null>, readArticles?: ReadMapArticles): AuthorizeReport {
  return async (pins, purpose, signal, articles) => {
    const lifetime = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
    await requireMapParents(pins, purpose, lifetime, async url => {
      const id = /^\/api\/world-memory\/records\/(wmobj_[a-f0-9]{24})$/.exec(String(url))?.[1];
      const detail = id && await read(id, lifetime);
      if (!detail) return new Response(null, { status: 404 });
      const { object, selectedSource, selectedSourceRecord, sourceHasMore, sources } = detail;
      return Response.json({ object, selectedSource, selectedSourceRecord, sourceHasMore, sources });
    });
    if (articles?.length) {
      const found = new Set(readArticles?.(articles).map(articleKey));
      if (!articles.every(row => found.has(articleKey(row)))) throw Error(MAP_ARTICLE_CHANGED);
    }
  };
}
