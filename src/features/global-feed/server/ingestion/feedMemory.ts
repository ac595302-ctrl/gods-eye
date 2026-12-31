import { createHash } from 'node:crypto';
import zlib from 'node:zlib';

/** What each publisher feed gave last time, so that a report is worked out once and not at every read of its feed: a feed of
 * 40 reports took 13 ms and 37 MB of short-lived objects, also when 38 of them were known (22 Dec 2026).
 * Owner: Global Feed's feed reader. Packed text outside the heap, 25 KB for each feed (as objects: 240 KB), 12 MB in all.
 * It stays when the person has left, because the collector works then. Nothing depends on it: a feed that is not here is
 * read in full. When it is full a random feed goes: feeds are read in turn, so the oldest is the one that is needed next. */
const LIMIT_BYTES = 12 * 1024 * 1024;
type Kept = { etag?: string; lastModified?: string; body: string; packed: Buffer };
type Read<T> = { item: string; report: T | null };
const mark = (text: string) => createHash('sha1').update(text).digest('base64').slice(0, 16);

export class FeedMemory<T> {
  private readonly feeds = new Map<string, Kept>();
  private held = 0;
  constructor(private readonly limit = LIMIT_BYTES) {}
  get bytes() { return this.held; }
  /** The last answer of a feed: what to ask the publisher with ("only if changed since"), and its reports if it has not. */
  last(key: string) {
    const kept = this.feeds.get(key);
    return kept && { etag: kept.etag, lastModified: kept.lastModified, reports: () => this.read(kept).flatMap(({ report }) => report ? [report] : []) };
  }
  /** The reports of this answer. An answer with the same text is not parsed; an item with the same text is not worked out. */
  async answer(key: string, body: string, validators: { etag?: string; lastModified?: string }, read: () => Promise<{ title?: string; items: unknown[] }>, report: (item: any, title: string | undefined, index: number) => T | null): Promise<T[]> {
    const same = mark(body), kept = this.feeds.get(key);
    if (kept?.body === same) { Object.assign(kept, { etag: undefined, lastModified: undefined }, validators); return this.last(key)!.reports(); }
    const known = new Map(kept && this.read(kept).map(({ item, report }) => [item, report]));
    // A round trip as text gives each field its own characters: a cut string keeps the whole body of the feed alive.
    const { title, items } = await read(), text = JSON.stringify(items.map((raw, index): Read<T> => {
      const item = mark(JSON.stringify([title, raw])), before = known.get(item);
      return { item, report: before !== undefined ? before : report(raw, title, index) };
    }));
    this.keep(key, { ...validators, body: same, packed: zlib.zstdCompressSync(text) });
    return (JSON.parse(text) as Read<T>[]).flatMap(({ report }) => report ? [report] : []);
  }
  private read(kept: Kept) { return JSON.parse(zlib.zstdDecompressSync(kept.packed).toString()) as Read<T>[]; }
  private drop(key: string) { this.held -= this.feeds.get(key)?.packed.length || 0; this.feeds.delete(key); }
  private keep(key: string, value: Kept) {
    this.drop(key);
    while (this.feeds.size && this.held + value.packed.length > this.limit) this.drop([...this.feeds.keys()][Math.floor(Math.random() * this.feeds.size)]);
    if (value.packed.length > this.limit) return;
    this.feeds.set(key, value); this.held += value.packed.length;
  }
}
