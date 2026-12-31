import { useSyncExternalStore } from 'react';
import type { LayerInsightInput } from '../runtime/layerInsights';

/** What each layer's Data layers view is built from, published by the globe (and the infrastructure scene): references to
 * the rows they already loaded. A UI projection only: memory, not persisted, rebuilt from the layers' own requests; a
 * layer that is off has none. The insight itself is built in Data layers (layerInsights.buildLayerInsight). */
const insights = new Map<string, LayerInsightInput>();
const listeners = new Set<() => void>();

export function publishLayerInsights(next: Readonly<Record<string, LayerInsightInput | null | undefined>>) {
  let changed = false;
  for (const [id, insight] of Object.entries(next)) {
    const held = insights.get(id);
    if (insight) { if (!held || !sameInput(held, insight)) { insights.set(id, insight); changed = true;
      if (typeof window !== 'undefined' && (insight.kind === 'cameras' || insight.kind === 'aircraft')) {
        void import('../runtime/visualLayerMemory').then(module => module.retainVisualLayer(id, insight))
          .catch(() => console.warn('World Map could not stage this layer',id));
      } } }
    else if (insights.delete(id)) changed = true;
  }
  if (changed) listeners.forEach(listener => listener());
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function useLayerInsightInput(id: string): LayerInsightInput | null {
  return useSyncExternalStore(subscribe, () => insights.get(id) || null, () => null);
}

/** The same rows (by reference) and settings: nothing to rebuild. */
function sameInput(a: LayerInsightInput, b: LayerInsightInput) {
  if (a.kind !== b.kind) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) if ((a as Record<string, unknown>)[key] !== (b as Record<string, unknown>)[key]) return false;
  return true;
}

/** Every loaded camera, by its layer, for stepping and searching from the camera card. */
export type CameraRow = { id: string; name: string; lat: number; lng: number; image?: string; info: any };
export type CameraLayerRows = { layerId: string; provider: string; rows: CameraRow[] };
let cameraSnapshot: { key: LayerInsightInput[]; value: CameraLayerRows[] } = { key: [], value: [] };
function readCameraLayers(): CameraLayerRows[] {
  const held = [...insights].flatMap(([layerId, input]) => input.kind === 'cameras' ? [{ layerId, input }] : []);
  if (held.length !== cameraSnapshot.key.length || held.some((item, index) => item.input !== cameraSnapshot.key[index]))
    cameraSnapshot = { key: held.map(item => item.input), value: held.map(({ layerId, input }) => ({ layerId, provider: (input as { provider: string }).provider, rows: (input as unknown as { rows: CameraRow[] }).rows })) };
  return cameraSnapshot.value;
}
export function useCameraLayers(): CameraLayerRows[] { return useSyncExternalStore(subscribe, readCameraLayers, readCameraLayers); }
