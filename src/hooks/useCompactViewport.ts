import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useFeatureViewportWidth } from '../platform/FeatureViewport';

export const COMPACT_VIEWPORT_QUERY = '(max-width: 900px)';
export const BELOW_LG_VIEWPORT_QUERY = '(max-width: 1023px)';

export function useCompactViewport(query: string = COMPACT_VIEWPORT_QUERY) {
  const host = useFeatureViewportWidth();
  const media = useMemo(() => window.matchMedia(query), [query]);
  const maximum = useMemo(() => /^\(max-width:\s*(\d+)px\)$/.exec(query), [query]);
  const snapshot = useCallback(() => {
    const width = host?.getWidth();
    return width != null && maximum ? width <= Number(maximum[1]) : media.matches;
  }, [host, maximum, media]);
  const subscribe = useCallback((listener: () => void) => {
    const release = host?.subscribe(listener);
    media.addEventListener('change', listener);
    return () => { release?.(); media.removeEventListener('change', listener); };
  }, [host, media]);
  // React compares the boolean snapshot: pixel changes inside one breakpoint
  // no longer rerender the feature subtree during a drag.
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
