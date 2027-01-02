import { useEffect, useMemo, useState } from 'react';
import { contourLevels, depthLevels, type ContourLevel } from '../runtime/contours';
import { decodeTerrain, type TerrainAnswer } from '../../../components/nodeEngine/located/terrainGrid';
import type { OverlayLineLayer } from './components/categoryModelRenderer';

/** Read terrain only for the settled regional view. Keep land at its measured altitude.
 * Depth contours share the sea surface and batch by emphasis. */
export const ELEVATION_MAX_RANGE = 1_800_000;
const noLevels: ContourLevel[] = [];
const cache = new Map<string, Promise<ContourLevel[]>>();

function viewBox(center: { lat: number; lng: number }, range: number) {
  const halfLat = Math.min(8, Math.max(.08, range / 111_000 * .55)), halfLng = Math.min(12, halfLat / Math.max(.25, Math.cos(center.lat * Math.PI / 180)));
  const round = (value: number) => Math.round(value * 20) / 20;
  const west = Math.max(-179.9, round(center.lng - halfLng)), east = Math.min(179.9, round(center.lng + halfLng));
  const south = Math.max(-84, round(center.lat - halfLat)), north = Math.min(84, round(center.lat + halfLat));
  return west < east && south < north ? { west, south, east, north } : null;
}

export function useElevationLines({ on, center, range, color, depthColor = color }: { on: boolean; center: { lat: number; lng: number }; range: number; color: string; depthColor?: string }) {
  const [loaded, setLoaded] = useState<{ key: string; levels: ContourLevel[] } | null>(null);
  const [state, setState] = useState<{ state: 'idle' | 'loading' | 'ready' | 'empty' | 'error'; message?: string }>({ state: 'idle' });
  const box = on && range > 0 && range <= ELEVATION_MAX_RANGE ? viewBox(center, range) : null;
  const key = box ? `${box.west},${box.south},${box.east},${box.north}` : '';
  // A slow or failed camera update must never leave the last view's terrain in the new legend.
  const levels = loaded?.key === key ? loaded.levels : noLevels;
  useEffect(() => {
    if (!on) { setLoaded(null); setState({ state: 'idle' }); return; }
    if (!box) { setLoaded(null); setState({ state: 'empty', message: 'Zoom in to a region to draw contours; from orbit the 3D map shows the relief.' }); return; }
    let cancelled = false;
    setLoaded(null);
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
    pending.then(found => { if (cancelled) return; setLoaded({ key, levels: found }); setState(found.length ? { state: 'ready' } : { state: 'empty', message: 'This view is flat: no contours to draw.' }); })
      .catch(error => { if (!cancelled) setState({ state: 'error', message: error instanceof Error ? error.message : 'Elevation could not be read.' }); });
    return () => { cancelled = true; };
  }, [on, key]);
  const lines = useMemo(() => contourBatches(levels, color, depthColor, key), [levels, color, depthColor, key]);
  const segments = levels.reduce((sum, level) => sum + level.segments.length, 0);
  return { lines, levels, health: on ? { ...state, count: segments || undefined } : null };
}

export function contourBatches(levels: readonly ContourLevel[], color: string, depthColor: string, key: string) {
  const lines: OverlayLineLayer[] = [];
  for (const level of levels) if (level.metres >= 0) {
    lines.push({ key: `contour:${level.metres}:${key}`, color, opacity: level.major ? 1 : .68,
      rings: level.segments, open: true, altitude: Math.max(5, level.metres + 8) });
  }
  for (const major of [false, true]) {
    const rings: number[][] = [];
    for (const level of levels) if (level.metres < 0 && level.major === major) {
      for (const segment of level.segments) rings.push(segment);
    }
    if (rings.length) lines.push({ key: `depth:${major ? 'index' : 'minor'}:${key}`, color: depthColor,
      opacity: major ? 1 : .66, rings, open: true, altitude: 6 });
  }
  return lines;
}
