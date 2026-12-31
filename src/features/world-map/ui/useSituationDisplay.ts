import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { NewsGeoPoint } from '../runtime/geographic-data/newsGeoExtraction';
import type { SituationWatch } from './situation';
import { isNoticeLayer } from '../contracts/restrictions';
import { situationStories } from './situationReport';
import { automaticSituationLayers, canShowAutomatically } from './situationLayerPicks';
import { useSituationSocialMedia } from './components/useSituationSocialMedia';

/** Derive a transient view from the confirmed situation. An explicit dismissal
 * wins over every refresh. These additions never rewrite the saved layer set. */
export function useSituationDisplay(
  sceneId: string | undefined, watch: SituationWatch | undefined, points: readonly NewsGeoPoint[],
  enabled: Record<string, boolean>, live: boolean,
) {
  const key = watch && sceneId ? JSON.stringify([sceneId, watch.area, watch.place?.placePath || watch.place?.label, watch.additionalPlaces, watch.words]) : '';
  const rows = useMemo(() => watch && key ? situationStories(points, watch, 5000) : undefined,
    [points, watch, key]);
  const [dismissed, setDismissed] = useState<{ key: string; ids: string[] }>({ key: '', ids: [] });
  const [hiddenZone, setHiddenZone] = useState('');
  // Map labels are opt-in per area. The feed and the operator's pins stay independent.
  const [postArea, setPostArea] = useState('');
  const showPosts = !!key && postArea === key;
  const social = useSituationSocialMedia(watch, !!key && live);
  const zone = !!key && key !== hiddenZone;
  const auto = useMemo(() => {
    if (!key || !watch || !live) return '';
    const pinned = (watch.cards || []).map(pin=>pin.layer).filter((id):id is string=>!!id && isNoticeLayer(id));
    const requested = [...new Set([...pinned,...automaticSituationLayers(watch, rows || [])])];
    return requested.filter(id => !enabled[id] && !(dismissed.key === key && dismissed.ids.includes(id))).join(',');
  }, [key, watch, rows, live, enabled, dismissed]);
  const layers = useMemo(() => auto ? { ...enabled, ...Object.fromEntries(auto.split(',').map(id => [id, true])) } : enabled,
    [enabled, auto]);
  const scope = useRef(key);
  useLayoutEffect(() => { scope.current = key; }, [key]);
  const setQuiet = (id: string, quiet: boolean) => {
    if (!key || scope.current !== key || !canShowAutomatically(id)) return;
    setDismissed(previous => {
      const ids = previous.key === key ? previous.ids : [];
      if (ids.includes(id) === quiet) return previous;
      return { key, ids: quiet ? [...ids, id] : ids.filter(value => value !== id) };
    });
  };
  const quiet = (id: string) => setQuiet(id, true);
  const overrideLayer = (id: string, enabled: boolean) => {
    const wasQuiet = dismissed.key === key && dismissed.ids.includes(id);
    setQuiet(id, !enabled);
    // Scope is read at Undo, after the operator may have changed watches.
    return () => setQuiet(id, wasQuiet);
  };
  return { rows, layers, quiet, overrideLayer, social, showPosts, togglePosts: () => setPostArea(showPosts ? '' : key), zone, toggleZone: () => setHiddenZone(zone ? key : ''), auto };
}

export type SituationDisplay = ReturnType<typeof useSituationDisplay>;
