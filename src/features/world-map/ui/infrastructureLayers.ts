import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useScreenShown } from '../../../platform/sessions/screenShown';
import { startVisibilityOwnedInterval } from '../../../utils/visibilityScheduler';
import { CHOKEPOINTS, runCableScenario, type CableLanding, type CableLine, type CableScenario } from '../runtime/cableNetwork';
import type { OverlayLineLayer } from './components/categoryModelRenderer';
import type { MapTheme } from './mapThemes';

/** Infrastructure on World Map (owner, 28 Nov 2026): submarine cables with a travelling flow, landing stations, plate
 * boundaries and outage scenarios, all from records kept in Unified Memory (cableDataset.ts, plateDataset.ts). One
 * store holds the fetched layers, the selected cable and the scenario, so the globe, the cable card and the scenario
 * panel read the same state. Fetching starts only when a layer is switched on; nothing here calls a model. */

export type CableLayer = { state: 'ready' | 'not_fetched'; reason?: string; revision?: string; attribution?: string; licence?: string; licenceNote?: string; inMemory?: boolean;
  details?: { read: number; total: number }; cables: CableLine[]; landings: CableLanding[] };
export type PlateLayer = { state: 'ready' | 'not_fetched'; reason?: string; revision?: string; attribution?: string; inMemory?: boolean;
  plates: Array<{ code: string; name: string; objectId: string }>; boundaries: Array<{ name: string; plateA: string; plateB: string; subduction: boolean; points: number[] }> };

type State = { cables: CableLayer | null; plates: PlateLayer | null; cableError: string | null; plateError: string | null; selectedCable: string | null; chokepoints: string[]; cutByHand: string[] };
let state: State = { cables: null, plates: null, cableError: null, plateError: null, selectedCable: null, chokepoints: [], cutByHand: [] };
const listeners = new Set<() => void>();
const set = (change: Partial<State>) => { state = { ...state, ...change }; listeners.forEach(listener => listener()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function useInfrastructure() { return useSyncExternalStore(subscribe, () => state, () => state); }
export const infrastructure = {
  read: () => state,
  selectCable(id: string | null) { set({ selectedCable: id }); },
  toggleChokepoint(id: string) { set({ chokepoints: state.chokepoints.includes(id) ? state.chokepoints.filter(item => item !== id) : [...state.chokepoints, id] }); },
  cutCable(id: string) { if (!state.cutByHand.includes(id)) set({ cutByHand: [...state.cutByHand, id] }); },
  restoreCable(id: string) { set({ cutByHand: state.cutByHand.filter(item => item !== id) }); },
  restoreAll() { set({ chokepoints: [], cutByHand: [] }); },
};

let cableLoad: Promise<void> | null = null, plateLoad: Promise<void> | null = null;
function loadCables(force = false) {
  if (cableLoad && !force) return cableLoad;
  cableLoad = fetch('/api/world-map/layers/cables', { credentials: 'same-origin' }).then(async response => {
    if (!response.ok) throw Error(`Cables did not load (HTTP ${response.status}).`);
    const value = await response.json();
    // Not fetched yet (dataset intake still to run): asked again later rather than kept for the session.
    if (value?.state !== 'ready') cableLoad = null;
    set({ cables: value, cableError: null });
  }).catch(error => { cableLoad = null; set({ cableError: error instanceof Error ? error.message : String(error) }); });
  return cableLoad;
}
function loadPlates(force = false) {
  if (plateLoad && !force) return plateLoad;
  plateLoad = fetch('/api/world-map/layers/plates', { credentials: 'same-origin' }).then(async response => {
    if (!response.ok) throw Error(`Plates did not load (HTTP ${response.status}).`);
    const value = await response.json();
    if (value?.state !== 'ready') plateLoad = null;
    set({ plates: value, plateError: null });
  }).catch(error => { plateLoad = null; set({ plateError: error instanceof Error ? error.message : String(error) }); });
  return plateLoad;
}
export const retryInfrastructure = { cables: () => loadCables(true), plates: () => loadPlates(true) };

/** The cable or station a Memory record id names, if the cable layer has it (fetches the layer once if needed). Used by
 * map search, so selecting a cable record opens its card on the map. */
export async function infrastructureForObject(objectId: string) {
  await loadCables();
  const layer = state.cables;
  if (!layer || layer.state !== 'ready') return null;
  const cable = layer.cables.find(item => item.objectId === objectId);
  if (cable) {
    // The middle of its longest route part, and a range that shows the whole route.
    const part = [...cable.parts].sort((a, b) => b.length - a.length)[0] || [];
    const middle = Math.floor(part.length / 4) * 2;
    let west = 180, east = -180, south = 90, north = -90;
    for (const line of cable.parts) for (let i = 0; i + 1 < line.length; i += 2) { west = Math.min(west, line[i]); east = Math.max(east, line[i]); south = Math.min(south, line[i + 1]); north = Math.max(north, line[i + 1]); }
    const span = Math.max(east - west, north - south);
    return { kind: 'cable' as const, id: cable.id, name: cable.name, lat: part[middle + 1] ?? (south + north) / 2, lng: part[middle] ?? (west + east) / 2, range: Math.max(400_000, Math.min(20_000_000, span * 111_000 * 2.2)), objectId };
  }
  const landing = layer.landings.find(item => item.objectId === objectId);
  return landing ? { kind: 'landing' as const, id: landing.id, name: landing.name, lat: landing.lat, lng: landing.lng, range: 400_000, objectId } : null;
}

export type InfrastructureScene = { lines: OverlayLineLayer[]; landings: CableLanding[]; cables: CableLine[]; scenario: CableScenario | null;
  health: { cables?: { state: 'loading' | 'ready' | 'empty' | 'error'; message?: string; count?: number }; plates?: { state: 'loading' | 'ready' | 'empty' | 'error'; message?: string; count?: number } } };

const EMPTY: CableLine[] = [];
/** Lines and click targets for the switched-on infrastructure layers. Landing stations are limited to those nearest the
 * view (at most `landingLimit`), so a global view stays light. */
export function useInfrastructureScene({ cablesOn, platesOn, theme, center, range, landingLimit = 160 }: { cablesOn: boolean; platesOn: boolean; theme: MapTheme; center: { lat: number; lng: number }; range: number; landingLimit?: number }): InfrastructureScene {
  const store = useInfrastructure();
  // A layer whose files are not fetched yet (or whose read failed) asks again every minute while it is on.
  const cablesReady = store.cables?.state === 'ready', platesReady = store.plates?.state === 'ready';
  const seen = useScreenShown();
  useEffect(() => { if (!cablesOn || !seen) return; void loadCables(); if (cablesReady) return; const timer = startVisibilityOwnedInterval(() => void loadCables(), 60_000); return () => timer.stop(); }, [cablesOn, cablesReady, seen]);
  useEffect(() => { if (!platesOn || !seen) return; void loadPlates(); if (platesReady) return; const timer = startVisibilityOwnedInterval(() => void loadPlates(), 60_000); return () => timer.stop(); }, [platesOn, platesReady, seen]);
  const cables = cablesOn && store.cables?.state === 'ready' ? store.cables.cables : EMPTY;
  const scenario = useMemo(() => cables.length && (store.chokepoints.length || store.cutByHand.length) ? runCableScenario(cables, store.cables!.landings, store.chokepoints, store.cutByHand) : null,
    [cables, store.cables, store.chokepoints, store.cutByHand]);
  // Line batches keep their arrays stable while the inputs are unchanged, so the overlay keeps its geometry.
  const cableLines = useMemo(() => {
    if (!cables.length) return [] as OverlayLineLayer[];
    const live: number[][] = [], planned: number[][] = [], cut: number[][] = [];
    for (const cable of cables) for (const part of cable.parts) (scenario?.cut.has(cable.id) ? cut : cable.planned ? planned : live).push(part);
    return [
      { key: 'cables-live', color: theme.palette.cable, opacity: .7, rings: live, open: true, flow: .75, altitude: 60 },
      ...(planned.length ? [{ key: 'cables-planned', color: theme.palette.cable, opacity: .22, rings: planned, open: true, altitude: 60 }] : []),
      ...(cut.length ? [{ key: 'cables-cut', color: theme.palette.outage, opacity: .85, rings: cut, open: true, altitude: 60 }] : []),
    ] as OverlayLineLayer[];
  }, [cables, scenario, theme]);
  const selectedLine = useMemo(() => {
    const cable = store.selectedCable ? cables.find(item => item.id === store.selectedCable) : null;
    return cable ? [{ key: 'cable-selected:' + cable.id, color: theme.palette.accent, opacity: 1, rings: cable.parts, open: true, flow: 1, altitude: 90 }] as OverlayLineLayer[] : [];
  }, [cables, store.selectedCable, theme]);
  const plateLines = useMemo(() => {
    if (!platesOn || store.plates?.state !== 'ready') return [] as OverlayLineLayer[];
    const ridge: number[][] = [], subduction: number[][] = [];
    for (const line of store.plates.boundaries) (line.subduction ? subduction : ridge).push(line.points);
    return [
      { key: 'plates-boundaries', color: theme.palette.plate, opacity: .55, rings: ridge, open: true, altitude: 50 },
      { key: 'plates-subduction', color: theme.palette.subduction, opacity: .8, rings: subduction, open: true, altitude: 50 },
    ] as OverlayLineLayer[];
  }, [platesOn, store.plates, theme]);
  const landings = useMemo(() => {
    if (!cables.length) return [] as CableLanding[];
    const all = store.cables!.landings.filter(landing => landing.cableIds.length);
    // Near the view first; from far out, the best-connected stations.
    const far = range > 8_000_000;
    const score = (landing: CableLanding) => far ? -landing.cableIds.length : Math.abs(landing.lat - center.lat) + Math.abs(((landing.lng - center.lng + 540) % 360) - 180) * Math.cos(center.lat * Math.PI / 180);
    return [...all].sort((a, b) => score(a) - score(b)).slice(0, far ? Math.min(60, landingLimit) : landingLimit);
  }, [cables, store.cables, center.lat, center.lng, range, landingLimit]);
  const health: InfrastructureScene['health'] = {
    ...(cablesOn ? { cables: store.cableError ? { state: 'error' as const, message: store.cableError } : !store.cables ? { state: 'loading' as const } : store.cables.state !== 'ready' ? { state: 'empty' as const, message: store.cables.reason } : { state: 'ready' as const, count: store.cables.cables.length } } : {}),
    ...(platesOn ? { plates: store.plateError ? { state: 'error' as const, message: store.plateError } : !store.plates ? { state: 'loading' as const } : store.plates.state !== 'ready' ? { state: 'empty' as const, message: store.plates.reason } : { state: 'ready' as const, count: store.plates.boundaries.length } } : {}),
  };
  return { lines: useMemo(() => [...plateLines, ...cableLines, ...selectedLine], [plateLines, cableLines, selectedLine]), landings, cables, scenario, health };
}

export { CHOKEPOINTS };
