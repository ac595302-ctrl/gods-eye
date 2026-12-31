import { useEffect, useSyncExternalStore } from 'react';
import { fetchNewsFeed } from '../../../utils/newsFeedClient';
import type { CardCoverage, CardCoverageStory } from '../runtime/sources-review/cardCoverage';
import type { CoverageRequest } from './useCoveragePool';

/** Who else carries the story of a card, by article ID. The server groups reports it already holds (Coverage Lens's own
 * pool, so the count on the card is the count of the page behind it): no source is read and no model runs. It is asked
 * after the cards stand, and at most once in two minutes for one list. */
const PAUSE_MS = 1_200, AGAIN_MS = 2 * 60_000, LISTS = 6;
const known = new Map<string, { at: number; stories: Map<string, CardCoverage> }>(), listeners = new Set<() => void>();
const find = (id: string) => { for (const list of [...known.values()].reverse()) { const story = list.stories.get(id); if (story) return story; } return undefined; };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export const useCardCoverage = (articleId: string) => useSyncExternalStore(subscribe, () => find(articleId));

export function useCardCoverageRead(enabled: boolean, request: CoverageRequest | null) {
  const list = request?.cacheKey || '', generation = request?.generatedAt || '';
  useEffect(() => {
    if (!enabled || !request || Date.now() - (known.get(list)?.at || 0) < AGAIN_MS) return;
    const controller = new AbortController(), timer = window.setTimeout(() => {
      if (document.hidden) return;
      const params = new URLSearchParams(request.params);
      params.delete('refresh'); params.set('page', '0'); params.set('coverage', '1'); params.set('marks', '1');
      fetchNewsFeed(`/api/news/feed?${params.toString()}`, { signal: controller.signal, cache: 'no-store' }).then(reply => {
        const stories = (reply as { stories?: CardCoverageStory[] }).stories;
        if (controller.signal.aborted || !Array.isArray(stories)) return;
        known.delete(list); known.set(list, { at: Date.now(), stories: new Map(stories.flatMap(({ ids, count, publishers }) => { const story = { count, publishers }; return ids.map(id => [id, story] as const); })) });
        while (known.size > LISTS) known.delete(known.keys().next().value!);
        for (const listener of listeners) listener();
      }).catch(() => undefined); // The button works without a count.
    }, PAUSE_MS);
    return () => { window.clearTimeout(timer); controller.abort(); };
    // The key names the list; the request object changes identity on every reply of the feed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, list, generation]);
}
