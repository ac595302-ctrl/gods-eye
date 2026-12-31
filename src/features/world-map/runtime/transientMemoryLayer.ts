import { memoryMapLayerSchema, type MemoryMapLayer } from '../../../shared/memoryMapLayer';

/** Universal handoffs are a transient selection of canonical records, not a saved layer.
 * Re-resolve the placed records under World Map's current grants before drawing them. */
export function isTransientMemoryLayer(layer: MemoryMapLayer | null): boolean {
  return Boolean(layer && layer.id === 'handoff-memory-layer' && layer.from.scope.startsWith('universal-handoff:'));
}

export type TransientSelection = { objectId: string; expectedRevision: number };
/** The launch's return path carries all selected IDs, including records without a location. */
export function parseTransientSelection(input: unknown): TransientSelection[] | null {
  if (!Array.isArray(input) || !input.length || input.length > 60) return null;
  const selected: TransientSelection[] = [], seen = new Set<string>();
  for (const value of input) {
    if (!value || typeof value !== 'object') return null;
    const item = value as { objectId?: unknown; revision?: unknown };
    if (typeof item.objectId !== 'string' || !item.objectId.trim() || item.objectId !== item.objectId.trim() || item.objectId.length > 180 ||
        typeof item.revision !== 'number' || !Number.isSafeInteger(item.revision) || item.revision < 0 || seen.has(item.objectId)) return null;
    seen.add(item.objectId);
    selected.push({ objectId: item.objectId, expectedRevision: item.revision });
  }
  return selected;
}

export async function readTransientMemoryLayer(layer: MemoryMapLayer, selection: readonly TransientSelection[] | null | undefined, signal: AbortSignal): Promise<MemoryMapLayer | null> {
  // Older launch payloads carried only the placed IDs. They remain readable, but any
  // omitted records are honestly counted as unchecked below.
  if (selection === null) return null;
  const records = selection ?? layer.placements.map(point => ({ objectId: point.id }));
  const ids = records.map(record => record.objectId), requested = new Set(ids);
  if (!ids.length || ids.length > 60 || requested.size !== ids.length || ids.length > layer.records ||
      (selection !== undefined && ids.length !== layer.records) || layer.placements.some(point => !requested.has(point.id))) return null;
  const response = await fetch('/api/world-memory/handoff', {
    method: 'POST', credentials: 'same-origin', cache: 'no-store', signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ version: 1, origin: 'world-map', intent: 'send', destination: 'world-map', records }),
  });
  if (!response.ok) return null;
  const body: unknown = await response.json();
  if (!body || typeof body !== 'object') return null;
  const result = body as { version?: unknown; destination?: unknown; items?: unknown };
  if (result.version !== 1 || result.destination !== 'world-map' || !Array.isArray(result.items) || result.items.length !== ids.length) return null;
  const expected = new Map<string, number | undefined>(records.map(record => [record.objectId, 'expectedRevision' in record ? record.expectedRevision : undefined] as const));
  const byId = new Map<string, { id: string; label: string; type: string; lat: number; lng: number; basis: string; approximate?: boolean } | null>();
  const titles = new Map<string, string>();
  for (const value of result.items) {
    if (!value || typeof value !== 'object') return null;
    const item = value as { objectId?: unknown; revision?: unknown; title?: unknown; kind?: unknown; subtype?: unknown; location?: unknown };
    if (typeof item.objectId !== 'string' || !requested.has(item.objectId) || byId.has(item.objectId) || typeof item.title !== 'string' || typeof item.kind !== 'string' ||
        typeof item.revision !== 'number' || !Number.isSafeInteger(item.revision) || item.revision < 0 ||
        (expected.get(item.objectId) !== undefined && expected.get(item.objectId) !== item.revision)) return null;
    titles.set(item.objectId,item.title);
    if (item.location === null) { byId.set(item.objectId, null); continue; }
    if (!item.location || typeof item.location !== 'object') return null;
    const location = item.location as { lat?: unknown; lng?: unknown; basis?: unknown };
    if (typeof location.lat !== 'number' || !Number.isFinite(location.lat) || Math.abs(location.lat) > 90 ||
        typeof location.lng !== 'number' || !Number.isFinite(location.lng) || Math.abs(location.lng) > 180 ||
        (location.basis !== 'recorded' && location.basis !== 'approximate')) return null;
    byId.set(item.objectId, { id: item.objectId, label: item.title.slice(0, 400),
      type: (typeof item.subtype === 'string' && item.subtype || item.kind).slice(0, 40), lat: location.lat, lng: location.lng,
      basis: location.basis === 'approximate' ? 'Approximate place from the current Memory record' : 'Coordinate recorded in the current Memory record',
      ...(location.basis === 'approximate' ? { approximate: true } : {}) });
  }
  const placements = ids.flatMap(id => { const point = byId.get(id); return point ? [point] : []; });
  // Only old handoffs without the complete selection can have unchecked records.
  const notChecked = Math.max(0, layer.records - ids.length);
  const name = layer.records === 1 ? `Handoff · ${titles.get(ids[0]) || 'record'}`.slice(0, 160)
    : `Handoff · ${placements.length} placed of ${layer.records}`;
  const parsed = memoryMapLayerSchema.safeParse({ ...layer, name, placements, relations: [], unplaced: ids.length - placements.length,
    ...(notChecked ? { notChecked } : { notChecked: undefined }) });
  return parsed.success ? parsed.data : null;
}
