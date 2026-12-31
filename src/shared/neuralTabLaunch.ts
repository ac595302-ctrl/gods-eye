/** A Neural Map tab's record as a navigation target: identifiers only. Neural Map reads the record under current Memory
 * policy and selects the tab (or adds it first when this device lacks it). Keep this module free of feature and adapter
 * imports: the window shell loads it. */
export type NeuralTabLaunch = { recordId: string; sourceId: string; namespace: string };
export const NEURAL_TAB_SOURCE_PREFIX = 'wm_app_data_neural-map-tabs_';

const part = (value: unknown, limit: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= limit;

/** The launch value, or null: three bounded identifiers, and a source that is a map tab's own source. */
export function parseNeuralTabLaunch(value: unknown): NeuralTabLaunch | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { recordId, sourceId, namespace } = value as Record<string, unknown>;
  if (!part(recordId, 180) || !part(sourceId, 300) || !part(namespace, 100)) return null;
  if (!sourceId.startsWith(NEURAL_TAB_SOURCE_PREFIX) || sourceId.length === NEURAL_TAB_SOURCE_PREFIX.length) return null;
  return { recordId, sourceId, namespace };
}
