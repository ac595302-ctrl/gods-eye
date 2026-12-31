/**
 * Restart-surviving snapshots for World Map provider layers (weather, traffic, earthquakes, threats,
 * fires, cameras, aviation, satellites), so a layer shows its last result at once after the app
 * restarts, labelled with its time, while the live refresh runs.
 *
 * Declaration (working agreement: new persistence states its owner and contract first):
 * - Owner: World Map layer requests (`useMapLayerRequest`). Not a research store: these are public
 *   provider responses, never canonical records, and nothing here is read by Memory, maps or models.
 * - Identity: layer id + scope (the request's query). A different scope never borrows a snapshot.
 * - Revision: the provider time, with request start as a local tie-breaker for simultaneous
 *   viewers of a corrected response. Legacy entries have no tie-breaker. This is not a provider revision.
 * - Bounds: 24 entries, 4 MB per entry (serialized), 24 MB in all; least recently written first out.
 * - Invalidation: entries older than their allowed age are ignored; a newer response replaces.
 * - Migration: version 2 indexes the existing time and byte count, preserving version 1 entries.
 * - Recovery: any read, parse or quota failure is ignored and the layer simply loads live.
 */
/** After a restart a snapshot may be a few hours old: up to 3 hours (or the layer's own refresh interval). */
export const MAP_LAYER_PERSISTED_MAX_AGE_MS = 3 * 3600_000;
const DB_NAME = 'gods-eye-map-layer-snapshots';
const STORE = 'snapshots';
const ENTRY_LIMIT = 24;
const ENTRY_BYTES = 4 * 1024 * 1024;
const TOTAL_BYTES = 24 * 1024 * 1024;

export type PersistedLayerSnapshot = { key: string; json: string; count: number; updatedAt: number; bytes: number; requestedAt?: number };

let opening: Promise<IDBDatabase | null> | null = null;
function database(): Promise<IDBDatabase | null> {
  if (opening) return opening;
  opening = new Promise(resolve => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const request = indexedDB.open(DB_NAME, 2);
      request.onupgradeneeded = () => {
        const store = request.result.objectStoreNames.contains(STORE)
          ? request.transaction!.objectStore(STORE)
          : request.result.createObjectStore(STORE, { keyPath: 'key' });
        if (!store.indexNames.contains('age-size')) store.createIndex('age-size', ['updatedAt', 'bytes']);
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); opening = null; };
        db.onclose = () => { opening = null; };
        resolve(db);
      };
      request.onerror = () => { opening = null; resolve(null); };
      request.onblocked = () => {
        request.onsuccess = () => request.result.close();
        opening = null; resolve(null);
      };
    } catch { resolve(null); }
  });
  return opening;
}

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | null> {
  return database().then(db => new Promise<T | null>(resolve => {
    if (!db) return resolve(null);
    try {
      const transaction = db.transaction(STORE, mode), request = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request ? request.result : null);
      transaction.onerror = transaction.onabort = () => resolve(null);
    } catch { resolve(null); }
  }));
}

/** The stored snapshot for this layer and scope, if it is younger than maxAgeMs; otherwise null. */
export async function readPersistedLayerSnapshot<T>(key: string, maxAgeMs: number, now = Date.now()): Promise<{ value: T; count: number; updatedAt: number; requestedAt?: number } | null> {
  const entry = await run<PersistedLayerSnapshot | undefined>('readonly', store => store.get(key) as IDBRequest<PersistedLayerSnapshot | undefined>);
  if (!entry || typeof entry.json !== 'string' || !Number.isFinite(entry.updatedAt)) return null;
  // An asynchronous delete here can race a newer response in another window.
  if (entry.updatedAt > now + 60_000 || now - entry.updatedAt >= maxAgeMs) return null;
  try { return { value: JSON.parse(entry.json) as T, count: entry.count, updatedAt: entry.updatedAt, requestedAt: entry.requestedAt }; } catch { return null; }
}

// If the upstream clock is unchanged, the later-started read wins over a
// delayed response. For an exact tie accept the last delivery, including corrections.
export function supersededLayerRead(stored: {updatedAt:number; requestedAt?:number} | null | undefined, updatedAt:number, requestedAt?:number) {
  return !!stored && (stored.updatedAt > updatedAt ||
    (stored.updatedAt === updatedAt && (stored.requestedAt ?? 0) > (requestedAt ?? 0)));
}

/** A quota or storage failure never blocks fresh data. Only return 'superseded'
 * when a more recent response for the same scope was actually observed. */
export async function writePersistedLayerSnapshot(key: string, value: unknown, count: number, updatedAt: number, requestedAt?: number) {
  let json: string;
  try { json = JSON.stringify(value); } catch { return; }
  if (!json || !Number.isFinite(updatedAt) || updatedAt <= 0 || updatedAt > Date.now() + 60_000) return;
  const bytes = json.length * 2;
  // A key cursor visits the tiny index only. Check monotonicity, replace and
  // enforce both bounds inside one transaction, including across app windows.
  let superseded = false;
  await run('readwrite', store => {
    const rows: Array<{ id: IDBValidKey; at: number; bytes: number }> = [];
    const read = store.index('age-size').openKeyCursor(null, 'prev');
    read.onsuccess = () => {
      const cursor = read.result;
      if (cursor) {
        const [at, size] = cursor.key as number[];
        const id = cursor.primaryKey;
        if (id === key && at > updatedAt && at <= Date.now() + 60_000) { superseded = true; return; }
        if (id === key && at === updatedAt && requestedAt !== undefined) {
          // Read the full entry only for a tied provider receipt. Keep the
          // comparison and put in this same serialized IndexedDB transaction.
          const previous = store.get(id);
          previous.onsuccess = () => {
            if (supersededLayerRead(previous.result, updatedAt, requestedAt)) superseded = true;
            else cursor.continue();
          };
          return;
        }
        if (id !== key) rows.push({ id, at, bytes: size });
        cursor.continue();
        return;
      }
      if (bytes <= ENTRY_BYTES) {
        store.put({ key, json, count, updatedAt, bytes, requestedAt } satisfies PersistedLayerSnapshot);
        rows.unshift({ id: key, at: updatedAt, bytes });
        rows.sort((a, b) => b.at - a.at);
      } else store.delete(key);
      let total = 0;
      for (const [index, entry] of rows.entries()) {
        total += entry.bytes;
        if (index >= ENTRY_LIMIT || total > TOTAL_BYTES) store.delete(entry.id);
      }
    };
  });
  return superseded ? 'superseded' as const : undefined;
}
