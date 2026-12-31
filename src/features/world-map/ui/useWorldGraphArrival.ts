import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { useDisplayGraph } from '../../unified-memory/runtime/graphArrival';
import { strokePage, worldGraphOverlay, type WorldGraphScene } from '../runtime/worldGraphOverlay';

export function useWorldGraphArrival(ticket: unknown, performanceMode: boolean) {
  const arrival = useDisplayGraph(ticket, 'world-map');
  const checked = arrival?.status === 'ready' ? arrival.graph : undefined;
  const view = useMemo(() => checked ? worldGraphOverlay(checked) : null, [checked]);
  const [available, setAvailable] = useState(false);
  const [requested, setPage] = useState(0);
  const [pick, setPick] = useState<{ index: number } | null>(null);
  const select = useCallback((index: number) => setPick({ index }), []);
  const lines = useMemo(() => view && strokePage(view, performanceMode, requested), [view, performanceMode, requested]);
  const scene = useMemo<WorldGraphScene | undefined>(() => available && view && lines
    ? { sites: view.sites, strokes: lines.strokes, pick: select } : undefined, [available, view, lines, select]);
  useLayoutEffect(() => {
    setPick(null);
    setPage(0);
  }, [view]);
  return arrival ? { arrival, view, lines, scene, pick, setAvailable, setPage } : null;
}
export type WorldGraphArrival = NonNullable<ReturnType<typeof useWorldGraphArrival>>;
