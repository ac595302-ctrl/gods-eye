import { useEffect, useRef } from 'react';
import type { MapCamera } from './orbitalModelRenderer';

const loadSpace = () => import('./mapSpace');

/** Visibility gates the first allocation. Once drawn, the tiny background
 * material belongs to the globe. mapOverlay already pauses frames and shrinks
 * its canvas when parked. Disposing here on hide recompiled on every return. */
export function useMapSpace(map: MapCamera | null, shown: boolean, load = loadSpace) {
  const release = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => {
    release.current?.();
    release.current = undefined;
  }, [map]);
  useEffect(() => {
    if (!map || !shown || release.current) return;
    let cancelled = false;
    void load().then(({ addMapSpace }) => {
      if (!cancelled) release.current = addMapSpace(map);
    }).catch(() => { /* Keep the native globe usable without WebGL. */ });
    return () => { cancelled = true; };
  }, [map, shown, load]);
}
