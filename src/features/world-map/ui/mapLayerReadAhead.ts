import { loadPointLayer, type MAP_POINT_ADAPTERS } from './layerAdapters';
import { readPersistedLayerSnapshot, writePersistedLayerSnapshot, MAP_LAYER_PERSISTED_MAX_AGE_MS } from './mapLayerSnapshotStore';
import { MAP_LAYER_SNAPSHOT_MAX_AGE_MS, recallMapLayerSnapshot, rememberMapLayerSnapshot } from './useMapLayerRequest';

/** Small public layers, read before they are switched on (owner, 22 Dec 2026: "All data layers load in instantly").
 *
 * Once the map stands still and the page is idle, one layer after the other: the copy on this computer first, the source
 * only when that copy is older than half an hour. Each answer is a few tens of kilobytes, free of charge, and the server
 * keeps it too. `used` marks a layer that is read ahead only after the person has used it: its source needs a key, or its
 * answer is also kept in Memory. An answer waits in the same short-lived copy that a switched-off layer leaves behind
 * (useMapLayerRequest): no store of its own, nothing is drawn, nothing goes to Memory. A failure is silent: the switch
 * itself reads again and says what is wrong. */
const AHEAD: ReadonlyArray<{ id: string; adapter: keyof typeof MAP_POINT_ADAPTERS; used?: true }> = [
  { id: 'earthquakes', adapter: 'earthquakes' }, { id: 'threats', adapter: 'threats' }, { id: 'worldOutages', adapter: 'outages' },
  { id: 'cyberC2', adapter: 'cyberC2', used: true }, { id: 'firms', adapter: 'firms', used: true },
];

export async function readLayersAhead(on: Record<string, boolean | undefined>, signal: AbortSignal, read = loadPointLayer, now = Date.now) {
  let asked = 0;
  for (const { id, adapter, used } of AHEAD) {
    if (signal.aborted) return asked;
    const key = `${id}\u0000`;
    if (on[id] || recallMapLayerSnapshot(key, now())) continue;
    const stored = await readPersistedLayerSnapshot<Awaited<ReturnType<typeof loadPointLayer>>>(key, MAP_LAYER_PERSISTED_MAX_AGE_MS);
    if (signal.aborted) return asked;
    if (stored && now() - stored.updatedAt < MAP_LAYER_SNAPSHOT_MAX_AGE_MS) { rememberMapLayerSnapshot(key, stored.value, stored.count, stored.updatedAt); continue; }
    if (used && !stored) continue;
    asked += 1;
    const value = await read(adapter, signal).catch(() => null);
    if (!value || signal.aborted) continue;
    rememberMapLayerSnapshot(key, value, value.rows.length, now());
    void writePersistedLayerSnapshot(key, value, value.rows.length, now());
  }
  return asked;
}
