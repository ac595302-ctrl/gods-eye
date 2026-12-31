import { useEffect, type Dispatch, type SetStateAction } from 'react';
import { useNewsStore } from '../../../store/useNewsStore';
import { fetchNewsFeed } from '../../../utils/newsFeedClient';
import { runPool } from '../../../utils/asyncPool';
import { boundedLayerResults, type WorldMapLiveLayerLoader } from './liveLayerLoader';

const layers = {
  WORLD: 'newsWorld', FINANCE: 'newsFinance', TECHNOLOGY: 'newsTechnology',
  CYBERSECURITY: 'newsCybersecurity', SPORTS: 'newsSports', ENTERTAINMENT: 'newsPop',
  SCIENCE: 'newsScience', HEALTH: 'newsHealth', CLIMATE: 'newsClimate',
} as const;
type Topic = keyof typeof layers;
const topics = Object.keys(layers) as Topic[];
const STALE_AFTER_MS = 4 * 60_000;
const CACHED_REFRESHING = 'Showing cached primary map news while live updates refresh.';

/** One primary acquisition turn per visibility, enabled-topic selection or explicit refresh.
 * Incoming pages (including ones from another Feed surface) may satisfy the queued work,
 * but must not restart the pool or repeatedly retry a failed topic. */
export function usePrimaryMapNews({ readNews, activeLayers, newsAskedAt, loader, setPrimarySnapshotReady, setLiveLayerStatus }: {
  readNews: boolean; activeLayers: Record<string, boolean>; newsAskedAt: number; loader: WorldMapLiveLayerLoader;
  setPrimarySnapshotReady: Dispatch<SetStateAction<boolean>>; setLiveLayerStatus: Dispatch<SetStateAction<string | null>>;
}) {
  const newsTopicsOn = topics.filter(topic => activeLayers[layers[topic]]).join(',');
  useEffect(() => {
    if (!readNews) return;
    let effectActive = true;
    const enabled = new Set(newsTopicsOn.split(','));
    const needsRead = (topic: Topic) => {
      const { globalNews, lastFetchedGlobal } = useNewsStore.getState();
      const last = lastFetchedGlobal[topic] || 0;
      return !globalNews[topic]?.length || Date.now() - last > STALE_AFTER_MS || last < newsAskedAt;
    };
    const topicsToLoad = topics.filter(topic => {
      if (enabled.has(topic)) return needsRead(topic);
      loader.cancel('primary-news', topic);
      return false;
    });
    const hasCachedPrimary = () => topics.some(topic => enabled.has(topic) && !!useNewsStore.getState().globalNews[topic]?.length);
    if (hasCachedPrimary()) {
      setPrimarySnapshotReady(true);
      if (topicsToLoad.length) setLiveLayerStatus(CACHED_REFRESHING);
    }
    if (!topicsToLoad.length) {
      setPrimarySnapshotReady(true);
      setLiveLayerStatus(null);
      return;
    }

    void runPool(topicsToLoad, 2, async topic => {
      if (!effectActive || !needsRead(topic)) return;
      const lastFetched = useNewsStore.getState().lastFetchedGlobal[topic] || 0;
      const request = loader.run({
        layer: 'primary-news', scope: topic, enabled: true,
        maxAgeMs: lastFetched < newsAskedAt ? 0 : undefined,
        load: async ({ signal, generation, isCurrent }) => {
          const pageSize = topic === 'WORLD' ? 60 : 36;
          const data = await fetchNewsFeed(`/api/news/feed?topic=${encodeURIComponent(topic)}&page=0&pageSize=${pageSize}&region=global&language=any`, { signal, headers: { 'X-GodsEye-Feed-Prefetch': '0' } });
          if (!isCurrent() || !loader.isCurrent('primary-news', topic, generation)) return;
          useNewsStore.getState().setGlobalNews(boundedLayerResults(data.articles || [], pageSize), topic);
        },
      });
      if (!request) return;
      try {
        await request.promise;
        if (effectActive && loader.isCurrent('primary-news', topic, request.generation)) setPrimarySnapshotReady(true);
      } catch (error: unknown) {
        if ((error as { name?: string })?.name === 'AbortError') return;
        if (!effectActive) return;
        if (loader.isCurrent('primary-news', topic, request.generation)) {
          const cached = hasCachedPrimary();
          setLiveLayerStatus(cached
            ? 'Live primary map news is unavailable; retained cached snapshot remains visible.'
            : 'Live primary map news is unavailable; enabled fallback layers are loading.');
          setPrimarySnapshotReady(ready => ready || cached);
        }
        console.warn(`World map unified ${topic} sync failed`, error);
      }
    }).finally(() => {
      // An outage cannot gate the independently useful regional/sports layers.
      if (effectActive) {
        setPrimarySnapshotReady(true);
        setLiveLayerStatus(status => status === CACHED_REFRESHING ? null : status);
      }
    });
    return () => { effectActive = false; };
  }, [readNews, newsTopicsOn, newsAskedAt, loader, setPrimarySnapshotReady, setLiveLayerStatus]);
}
