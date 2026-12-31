import { useSyncExternalStore } from 'react';
import type { MapLayerSymbol } from './mapLayerSymbol';

/** What Ask Map's full view draws on the globe: the captured records as points, the ones a tab picks out, story cards
 * and relation lines. Written by the full view, drawn by the map (AskMapOverlay, ConstructSurfaceScene). Paint only: the
 * records, their positions and their links come from the capture and Unified Memory. */
export type AskMapPointKind = 'stories' | 'events' | 'places';
export type AskMapCallout = { id: string; lat: number; lng: number; title: string; meta: string; source?: string; badge?: string;
  /** What kind of record it is, for its mark: a report shows its publisher, any other record its layer's symbol. */
  symbol?: MapLayerSymbol; onSelect(): void };
export type AskMapScene = {
  points: ReadonlyArray<{ id: string; lat: number; lng: number; kind: AskMapPointKind }>;
  /** Records drawn at full strength while the rest fade; null when nothing is picked out. */
  highlight: ReadonlySet<string> | null;
  /** Cards the tab asks for; null shows the map's own story cards. */
  callouts: readonly AskMapCallout[] | null;
  lines: ReadonlyArray<{ key: string; from: { lat: number; lng: number }; to: { lat: number; lng: number } }>;
  /** Free part of the view in px from each edge: cards stay out of the panels. */
  keepOut: ReadonlyArray<{ left: number; top: number; right: number; bottom: number }>;
};
export const EMPTY_ASK_MAP_SCENE: AskMapScene = { points: [], highlight: null, callouts: null, lines: [], keepOut: [] };

let scene: AskMapScene = EMPTY_ASK_MAP_SCENE;
const listeners = new Set<() => void>();
export function updateAskMapScene(change: Partial<AskMapScene>) {
  const keys = Object.keys(change) as Array<keyof AskMapScene>;
  if (keys.every(key => Object.is(scene[key], change[key]))) return;
  scene = { ...scene, ...change };
  listeners.forEach(listener => listener());
}
export function resetAskMapScene() { if (scene === EMPTY_ASK_MAP_SCENE) return; scene = EMPTY_ASK_MAP_SCENE; listeners.forEach(listener => listener()); }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const readAskMapScene = () => scene;
export function useAskMapScene() { return useSyncExternalStore(subscribe, readAskMapScene, () => EMPTY_ASK_MAP_SCENE); }
