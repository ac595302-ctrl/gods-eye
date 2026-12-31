/** Answers a map layer had, kept in this window for the moment it is switched on again. Bounded by number and by size, the
 * least recently used leaves first; emptied when World Map closes (`forgetMapAnswers`). Never a record: each one is a
 * copy of a public provider's or this app's own answer, and is asked again. */
export class KeptAnswers<T extends object> {
  private readonly kept = new Map<string, { value: T; bytes: number }>();
  private total = 0;
  constructor(private readonly maxEntries: number, private readonly maxBytes: number) { stores.add(this); }
  get(key: string) { const held = this.kept.get(key); if (held) { this.kept.delete(key); this.kept.set(key, held); } return held?.value; }
  set(key: string, value: T, bytes = roughBytes(value)) {
    this.delete(key);
    if (bytes > this.maxBytes) return;
    this.kept.set(key, { value, bytes }); this.total += bytes;
    for (const old of this.kept.keys()) { if (this.kept.size <= this.maxEntries && this.total <= this.maxBytes) break; this.delete(old); }
  }
  delete(key: string) { const held = this.kept.get(key); if (held) { this.total -= held.bytes; this.kept.delete(key); } }
  clear() { this.kept.clear(); this.total = 0; }
  get bytes() { return this.total; }
}
const stores = new Set<KeptAnswers<any>>();
export const forgetMapAnswers = () => { for (const store of stores) store.clear(); };

/** About how much memory a parsed answer takes. A long list is measured on forty of its items, so this costs nothing
 * beside the parsing itself. */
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
