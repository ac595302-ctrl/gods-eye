/** Compact coordinates only. No records, textures, scene objects or hidden engines. */
type Node = { id: string; x?: number; y?: number; z?: number; vx?: number; vy?: number; vz?: number };
type Link = { source?: unknown; target?: unknown; connection?: { id?: string }; label?: string };
/** Saved layouts record the spacing they were made with (neuralLayoutSpacing.ts); an older one seeds the positions
 * and settles again. Kept here, not imported, so the page does not load the layout forces. */
export const LAYOUT_SPACING = 13;
/** Saved by the 18 and 19 Dec 2026 builds only: a small map could be laid out as a thin band, for a very wide frame (the
 * Build island or inspector open; SHAPE_ASPECT_MAX in neuralLayoutSpacing.ts) or, in spacing 11, because its height was
 * measured from the camera's target (middleOf there). Such a layout is not used, not even as a seed: the map is laid
 * out anew. */
const STRIP_SPACINGS = new Set([9, 10, 11]);
/** The saved places are not used, so the camera that was kept with them shows nothing in particular: the new layout is
 * framed once. */
export const neuralLayoutReplaced = (value: NeuralLayoutState | null | undefined) => Boolean(value && STRIP_SPACINGS.has(value.spacing ?? 0));
/** Layouts saved before this spacing are flat (all records on one plane): they get a little depth before settling. */
const FIRST_DEEP_SPACING = 8;
export type NeuralLayoutState = { workspaceId: string; requestKey: string; topology: string; ids: string[]; positions: Float32Array; bytes: number; savedAt: number; spacing?: number };
const cache = new Map<string, NeuralLayoutState>();
const BUDGET = 16 * 1024 * 1024;
const endpoint = (value: unknown) => String(value && typeof value === 'object' ? (value as { id?: unknown }).id : value);
// One graph state is hashed once: restoring (every graph change) and saving (every settled layout)
// used to rehash every ID and link endpoint, ~30 ms each at 10,000 nodes. Keyed by the arrays
// themselves, with their lengths and the links array as a guard against in-place growth.
const topologyMemo = new WeakMap<readonly Node[], { links: readonly Link[]; nodeCount: number; linkCount: number; value: string }>();
export function neuralLayoutTopology(nodes: readonly Node[], links: readonly Link[]) {
  const memo = topologyMemo.get(nodes);
  if (memo && memo.links === links && memo.nodeCount === nodes.length && memo.linkCount === links.length) return memo.value;
  const value = hashTopologyV2(nodes, links);
  topologyMemo.set(nodes, { links, nodeCount: nodes.length, linkCount: links.length, value });
  return value;
}
// Per-ID hashes, reused across pages: Load next keeps most IDs, so a new graph state costs mostly
// map lookups instead of rehashing every character. Bounded; cleared when it grows past 400,000 IDs.
const idHashA = new Map<string, number>(), idHashB = new Map<string, number>();
function textHash(text: string): [number, number] {
  const known = idHashA.get(text);
  if (known !== undefined) return [known, idHashB.get(text)!];
  let a = 2166136261, b = 5381;
  for (let i = 0; i < text.length; i++) { a = Math.imul(a ^ text.charCodeAt(i), 16777619); b = Math.imul(b, 33) ^ text.charCodeAt(i); }
  if (idHashA.size > 400_000) { idHashA.clear(); idHashB.clear(); }
  idHashA.set(text, a); idHashB.set(text, b);
  return [a, b];
}
function hashTopologyV2(nodes: readonly Node[], links: readonly Link[]) {
  let a = 2166136261, b = 5381;
  const add = (text: string) => { const [ha, hb] = textHash(text); a = Math.imul(a ^ ha, 16777619); b = Math.imul(b, 33) ^ hb; };
  for (const node of nodes) add(String(node.id));
  for (const link of links) { add(endpoint(link.source)); add(endpoint(link.target)); add(link.connection?.id || link.label || ''); }
  return `v2:${nodes.length}:${links.length}:${a >>> 0}:${b >>> 0}`;
}
/** The original character-level hash: layouts saved before v2 are still compared exactly. */
export function legacyNeuralLayoutTopology(nodes: readonly Node[], links: readonly Link[]) {
  // Two independent ordered hashes plus counts. Stable endpoint IDs survive vendor mutation.
  let a = 2166136261, b = 5381;
  const add = (text: string) => { for (let i = 0; i < text.length; i++) { a = Math.imul(a ^ text.charCodeAt(i), 16777619); b = Math.imul(b, 33) ^ text.charCodeAt(i); } a = Math.imul(a ^ 0, 16777619); b = Math.imul(b, 33); };
  for (const node of nodes) add(String(node.id));
  for (const link of links) { add(endpoint(link.source)); add(endpoint(link.target)); add(link.connection?.id || link.label || ''); }
  return `${nodes.length}:${links.length}:${a >>> 0}:${b >>> 0}`;
}
function admit(value: NeuralLayoutState) {
  cache.delete(value.workspaceId); cache.set(value.workspaceId, value);
  let total = [...cache.values()].reduce((sum, item) => sum + item.bytes, 0);
  for (const [id, item] of cache) { if (total <= BUDGET && cache.size <= 8) break; cache.delete(id); total -= item.bytes; }
}
export function captureNeuralLayout(workspaceId: string, requestKey: string, nodes: readonly Node[], links: readonly Link[]) {
  if (!nodes.length || nodes.length > 100000 || nodes.some(node => ![node.x, node.y, node.z].every(Number.isFinite))) return null;
  const ids = nodes.map(node => String(node.id)), bytes = ids.reduce((sum, id) => sum + id.length * 2 + 32, nodes.length * 12);
  if (bytes > BUDGET) return null;
  const positions = new Float32Array(nodes.length * 3);
  nodes.forEach((node, i) => {
    positions[i * 3] = node.x!;
    positions[i * 3 + 1] = node.y!;
    positions[i * 3 + 2] = node.z!;
  });
  return { workspaceId, requestKey, topology: neuralLayoutTopology(nodes, links), ids, positions, bytes, savedAt: Date.now(), spacing: LAYOUT_SPACING };
}
/** Offsets each record by up to a fifth of the map's spread, in every direction, from a hash of its id. */
function addDepth(nodes: Node[]) {
  let sum = 0, count = 0;
  for (const node of nodes) if (Number.isFinite(node.x) && Number.isFinite(node.y) && Number.isFinite(node.z)) { sum += node.x! ** 2 + node.y! ** 2 + node.z! ** 2; count++; }
  const reach = count ? Math.sqrt(sum / count) * 0.2 : 0;
  if (!reach) return;
  for (const node of nodes) {
    if (!Number.isFinite(node.x)) continue;
    let hash = 2166136261; for (const char of String(node.id)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
    const part = (shift: number) => (((hash >>> shift) & 255) / 255) * 2 - 1;
    node.x! += part(0) * reach; node.y! += part(8) * reach; node.z! += part(16) * reach;
  }
}
const layoutIndices = new WeakMap<NeuralLayoutState, Map<string, number>>();
export function applyNeuralLayout(value: NeuralLayoutState | null | undefined, requestKey: string, nodes: Node[], links: readonly Link[]) {
  if (!value || value.requestKey !== requestKey) return false;
  if (neuralLayoutReplaced(value)) return false;
  // A layout made with older spacing seeds the positions and settles again.
  const exact = value.spacing === LAYOUT_SPACING && (value.topology.startsWith('v2:') ? value.topology === neuralLayoutTopology(nodes, links) : value.topology === legacyNeuralLayoutTopology(nodes, links));
  let indices = layoutIndices.get(value);
  if (!indices) {
    indices = new Map(value.ids.map((id, i) => [id, i]));
    layoutIndices.set(value, indices);
  }
  for (const node of nodes) {
    const index = indices.get(String(node.id));
    if (index === undefined) continue;
    const offset = index * 3;
    const x = value.positions[offset], y = value.positions[offset + 1], z = value.positions[offset + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    node.x = x; node.y = y; node.z = z;
    node.vx = node.vy = node.vz = 0;
  }
  // A flat layout has no depth for the forces to grow: give each record a small fixed offset (the same every time).
  if (!exact && (value.spacing ?? 0) < FIRST_DEEP_SPACING) addDepth(nodes);
  return exact;
}
let database: Promise<IDBDatabase | null> | undefined;
function db() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return database ??= new Promise<IDBDatabase | null>(resolve => {
    const request = indexedDB.open('gods-eye-neural-layout-cache', 2);
    let abandoned = false;
    request.onupgradeneeded = event => {
      const database = request.result;
      const layouts = database.objectStoreNames.contains('layouts')
        ? request.transaction!.objectStore('layouts') : database.createObjectStore('layouts', { keyPath: 'workspaceId' });
      const metadata = database.createObjectStore('metadata', { keyPath: 'workspaceId' });
      // Upgrade the optional cache without dropping a previously saved layout.
      // Cursor values are visited once rather than cloning the whole store.
      if (event.oldVersion > 0) {
        const cursor = layouts.openCursor();
        cursor.onsuccess = () => {
          const entry = cursor.result;
          if (!entry) return;
          const value = entry.value as NeuralLayoutState;
          metadata.put({ workspaceId: entry.primaryKey, bytes: Number.isFinite(value.bytes) && value.bytes >= 0 ? value.bytes : BUDGET + 1, savedAt: Number.isFinite(value.savedAt) ? value.savedAt : 0 });
          entry.continue();
        };
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      if (abandoned) { database.close(); return; }
      database.onversionchange = () => { database.close(); };
      resolve(database);
    };
    request.onerror = request.onblocked = () => { abandoned = true; resolve(null); };
  });
}
export async function rememberNeuralLayout(value: NeuralLayoutState | null) {
  if (!value) return;
  admit(value);
  const database = await db(); if (!database || cache.get(value.workspaceId) !== value) return;
  try {
    const tx = database.transaction(['layouts', 'metadata'], 'readwrite');
    const store = tx.objectStore('layouts'), metadata = tx.objectStore('metadata');
    store.put(value);
    metadata.put({ workspaceId: value.workspaceId, bytes: value.bytes, savedAt: value.savedAt });
    const all = metadata.getAll(); all.onsuccess = () => {
      const values = (all.result as Array<Pick<NeuralLayoutState, 'workspaceId' | 'bytes' | 'savedAt'>>).sort((a, b) => a.savedAt - b.savedAt);
      let total = values.reduce((sum, item) => sum + item.bytes, 0), count = values.length;
      for (const item of values) {
        if (item.workspaceId === value.workspaceId) continue;
        if (total > BUDGET || count > 8) {
          store.delete(item.workspaceId); metadata.delete(item.workspaceId);
          total -= item.bytes; count--;
        }
      }
    };
  } catch { /* Optional cache failure must not fail the renderer. */ }
}
export async function restoreNeuralLayout(workspaceId: string, requestKey: string) {
  const saved = cache.get(workspaceId); if (saved?.requestKey === requestKey) return saved;
  const database = await db(); if (!database) return null;
  return new Promise<NeuralLayoutState | null>(resolve => {
    try { const read = database.transaction('layouts').objectStore('layouts').get(workspaceId);
      read.onerror = () => resolve(null); read.onsuccess = () => {
        const value = read.result as NeuralLayoutState | undefined;
        if (!value || value.requestKey !== requestKey || !Array.isArray(value.ids) || !(value.positions instanceof Float32Array) || value.positions.length !== value.ids.length * 3 || value.bytes > BUDGET) return resolve(null);
        admit(value); resolve(value);
      };
    } catch { resolve(null); }
  });
}
export function clearNeuralLayoutSession() { cache.clear(); }
