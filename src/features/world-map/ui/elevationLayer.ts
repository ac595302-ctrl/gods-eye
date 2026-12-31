import { useEffect, useMemo, useState } from 'react';
import { contourLevels, depthLevels, type ContourLevel } from '../runtime/contours';
import { decodeTerrain, type TerrainAnswer } from '../../../components/nodeEngine/located/terrainGrid';
import type { OverlayLineLayer } from './components/categoryModelRenderer';

/** Elevation contours on World Map (native 29 Nov 2026: pale lines at 30 % were invisible on real terrain, so each look
 * has its own saturated contour colour and the lines are drawn at 50 %, every fifth at 88 %): from a regional zoom in (the 3D map already shows relief from orbit), the settled
 * view's terrain (the same tiles as place relief) becomes contour lines, each at its own height so it sits on the
 * relief. One read per rounded view box, kept for the session; nothing is fetched while the layer is off. */
export const ELEVATION_MAX_RANGE = 1_800_000;
const cache = new Map<string, Promise<ContourLevel[]>>();

function viewBox(center: { lat: number; lng: number }, range: number) {
  const halfLat = Math.min(8, Math.max(.08, range / 111_000 * .55)), halfLng = Math.min(12, halfLat / Math.max(.25, Math.cos(center.lat * Math.PI / 180)));
  const round = (value: number) => Math.round(value * 20) / 20;
  const west = Math.max(-179.9, round(center.lng - halfLng)), east = Math.min(179.9, round(center.lng + halfLng));
  const south = Math.max(-84, round(center.lat - halfLat)), north = Math.min(84, round(center.lat + halfLat));
  return west < east && south < north ? { west, south, east, north } : null;
}

export function useElevationLines({ on, center, range, color, depthColor = color }: { on: boolean; center: { lat: number; lng: number }; range: number; color: string; depthColor?: string }) {
  const [levels, setLevels] = useState<ContourLevel[]>([]);
  const [state, setState] = useState<{ state: 'idle' | 'loading' | 'ready' | 'empty' | 'error'; message?: string }>({ state: 'idle' });
  const box = on && range > 0 && range <= ELEVATION_MAX_RANGE ? viewBox(center, range) : null;
  const key = box ? `${box.west},${box.south},${box.east},${box.north}` : '';
  useEffect(() => {
    if (!on) { setLevels([]); setState({ state: 'idle' }); return; }
    if (!box) { setLevels([]); setState({ state: 'empty', message: 'Zoom in to a region to draw contours; from orbit the 3D map shows the relief.' }); return; }
    let cancelled = false;
    setState({ state: 'loading' });
    let pending = cache.get(key);
    if (!pending) {
      pending = fetch(`/api/world-map/terrain?bbox=${key}&columns=160`, { credentials: 'same-origin' })
        .then(async response => { if (!response.ok) throw Error((await response.json().catch(() => null))?.error || `Elevation HTTP ${response.status}`); return response.json() as Promise<TerrainAnswer>; })
        .then(answer => { const grid = { ...decodeTerrain(answer), missing: answer.missing }; return [...contourLevels(grid), ...depthLevels(grid)]; });
      cache.set(key, pending);
      pending.catch(() => cache.delete(key));
      if (cache.size > 24) cache.delete(cache.keys().next().value!);
    }
    pending.then(found => { if (cancelled) return; setLevels(found); setState(found.length ? { state: 'ready' } : { state: 'empty', message: 'This view is flat: no contours to draw.' }); })
      .catch(error => { if (!cancelled) setState({ state: 'error', message: error instanceof Error ? error.message : 'Elevation could not be read.' }); });
    return () => { cancelled = true; };
  }, [on, key]);
  // Depth lines (negative levels) lie on the sea surface, in the look's depth colour; land lines at their own height.
  const lines = useMemo<OverlayLineLayer[]>(() => levels.map(level => level.metres < 0
    ? { key: `depth:${level.metres}:${key}`, color: depthColor, opacity: level.major ? .8 : .42, rings: level.segments, open: true, altitude: 6 }
    : { key: `contour:${level.metres}:${key}`, color, opacity: level.major ? .88 : .5, rings: level.segments, open: true, altitude: Math.max(5, level.metres + 8) }), [levels, color, depthColor, key]);
  const segments = levels.reduce((sum, level) => sum + level.segments.length, 0);
  return { lines, levels, health: on ? { ...state, count: segments || undefined } : null };
}
