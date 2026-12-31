import { useEffect, useState } from 'react';
import type { Article } from '../../../store/useNewsStore';
import { fetchNewsFeed } from '../../../utils/newsFeedClient';
import { foundForStory } from './foundReports';
import { normalizeNewsRouterLayer, type NewsRouterLayer } from '../runtime/sources-review/newsCoverageLens';

export type CoverageRequest = { cacheKey: string; params: string; generatedAt?: string };
type CoveragePool = { key: string; cacheKey: string; articles: Article[]; layer: NewsRouterLayer };

/**
 * Coverage Lens stories across everything the feed has read and the last 48 hours of retained reports (16 Dec 2026),
 * asked once per feed generation. While a newer generation loads, the same section keeps its stories; another section
 * or region never shows them. If the request fails, the Lens groups the loaded page as before.
 */
export function useCoveragePool(enabled: boolean, request: CoverageRequest | null, topic: string) {
  const [pool, setPool] = useState<CoveragePool | null>(null);
  useEffect(() => () => foundForStory.clear(), []);
  const key = request ? `${request.cacheKey}|${request.generatedAt || ''}` : '';
  useEffect(() => {
    if (!enabled || !request || pool?.key === key) return;
    const controller = new AbortController();
    const params = new URLSearchParams(request.params);
    params.delete('refresh'); params.set('page', '0'); params.set('coverage', '1');
    fetchNewsFeed(`/api/news/feed?${params.toString()}`, { signal: controller.signal, cache: 'no-store' })
      .then((data: { articles?: Article[]; analysis?: NewsRouterLayer }) => {
        if (controller.signal.aborted || !Array.isArray(data?.articles) || !data.analysis?.clusters) return;
        setPool({ key, cacheKey: request.cacheKey, articles: data.articles, layer: normalizeNewsRouterLayer(data.analysis, data.articles, topic) });
      })
      .catch(() => undefined);
    return () => controller.abort();
    // The key names the request; the request object itself changes identity on every feed reply.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, key, topic]);
  return pool && request && pool.cacheKey === request.cacheKey ? pool : null;
}
