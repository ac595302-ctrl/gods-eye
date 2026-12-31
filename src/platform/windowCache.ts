/** What the window keeps so that the next screen is there at once: answers, photo addresses, quotes. The app's memory must
 * stay small too (owner, 22 Dec 2026), so each of these stores has a limit in entries and in bytes, the least recently used
 * entry goes first, and all of them empty when nobody has used the window for ten minutes. The screen on show keeps what it shows;
 * the next opening reads again. Unified Memory and the servers stay the only home of the records. */
export const QUIET_MS = 10 * 60_000;
const MB = 2 ** 20;

/** About how much memory a value takes. A long list is measured on forty of its items, so this costs nothing beside the
 * reading of the answer itself. */
export function roughBytes(value: unknown, depth = 0): number {
  if (typeof value === 'string') return 16 + value.length;
  if (value === null || typeof value !== 'object') return 8;
  if (ArrayBuffer.isView(value)) return 64 + value.byteLength;
  if (depth > 12) return 64;
  if (!Array.isArray(value)) return Object.values(value).reduce((sum: number, item) => sum + 8 + roughBytes(item, depth + 1), 32);
  const step = Math.max(1, Math.ceil(value.length / 40));
  let sum = 0, seen = 0;
  for (let at = 0; at < value.length; at += step) { sum += roughBytes(value[at], depth + 1); seen += 1; }
  return 32 + value.length * 8 + (seen ? sum / seen * value.length : 0);
}

const stores = new Set<{ name: string; most: number; mostBytes: number; size: number; bytes: number }>();
/** The stores of this window with their limits and what they hold now. */
export const windowCaches = () => [...stores].map(({ name, most, mostBytes, size, bytes }) => ({ name, entries: size, most, bytes, mostBytes }));

/** One line for the desktop's local log when the window has been quiet for ten minutes: its script memory, and what each
 * store held before it was emptied. Sizes and the stores' own names only. */
export type WindowMemory = { feature: 'window'; on: 'quiet'; heapMB: number; keptKB: number; stores: Record<string, number> };
export function windowMemory(): WindowMemory {
  const held = windowCaches().filter(store => store.entries), kilobytes = (bytes: number) => Math.ceil(bytes / 1024);
  const heap = typeof performance === 'undefined' ? undefined : (performance as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
  return { feature: 'window', on: 'quiet', heapMB: Math.round((heap ?? 0) / MB), keptKB: kilobytes(held.reduce((sum, store) => sum + store.bytes, 0)), stores: Object.fromEntries(held.map(store => [store.name, kilobytes(store.bytes)])) };
}
let tell: ((memory: WindowMemory) => void) | undefined;
export function watchWindowMemory(send: (memory: WindowMemory) => void) { tell = send; return () => { if (tell === send) tell = undefined; }; }

let usedAt = 0, timer: ReturnType<typeof setTimeout> | undefined;
const clears = new Set<() => void>();
const used = () => { usedAt = Date.now(); };
/** Runs once when the window has been quiet for ten minutes. One timer for all, and none while nothing is kept. */
function arm() {
  if (timer !== undefined || typeof window === 'undefined') return;
  if (!usedAt) { used(); for (const kind of ['pointerdown', 'keydown', 'wheel'] as const) window.addEventListener(kind, used, { capture: true, passive: true }); }
  timer = setTimeout(() => {
    timer = undefined;
    if (Date.now() - usedAt >= QUIET_MS) { tell?.(windowMemory()); emptyWindowCaches(); } else arm();
  }, Math.max(1000, usedAt + QUIET_MS - Date.now()));
  // A page's timer is a number. Outside a page (a test, the server) this one must not keep the process open.
  if (typeof timer === 'object') timer.unref?.();
}
export function emptyWindowCaches() { for (const clear of clears) clear(); }
/** For a store of another kind: `clear` runs when the window has been quiet for ten minutes. Call the result whenever
 * something is kept. */
export function clearsWhenQuiet(clear: () => void) { clears.add(clear); return arm; }

const withRecords = new Set<() => void>();
/** Records went to Trash, were deleted or are refused: the stores that show records start again. A store of another kind
 * that holds what records say names its `clear` here. */
export function clearsWithRecords(clear: () => void) { withRecords.add(clear); }
export function emptyRecordCaches() { for (const clear of withRecords) clear(); }

/** A Map with limits: the least recently used entry leaves first, and a value larger than the whole room is not kept.
 * `name` is a short word for the log; `holdsRecords` is for a store that keeps what records say. */
export class WindowCache<V> extends Map<string, V> {
  bytes = 0;
  private sizes = new Map<string, number>();
  constructor(readonly name: string, readonly most: number, readonly mostBytes = MB, holdsRecords = false) {
    super();
    const clear = () => this.clear();
    stores.add(this); clears.add(clear); if (holdsRecords) withRecords.add(clear);
  }
  override get(key: string) {
    const value = super.get(key);
    if (value !== undefined) { super.delete(key); super.set(key, value); }
    return value;
  }
  override set(key: string, value: V) {
    this.delete(key);
    const size = key.length + roughBytes(value);
    if (size > this.mostBytes) return this;
    super.set(key, value); this.sizes.set(key, size); this.bytes += size;
    while (this.size > this.most || this.bytes > this.mostBytes) this.delete(this.keys().next().value!);
    arm();
    return this;
  }
  override delete(key: string) {
    this.bytes -= this.sizes.get(key) ?? 0; this.sizes.delete(key);
    return super.delete(key);
  }
  override clear() { super.clear(); this.sizes.clear(); this.bytes = 0; }
}
