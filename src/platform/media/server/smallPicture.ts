import { createRequire } from 'node:module';

/** A list thumbnail of a picture the app already read (19 Dec 2026). A row draws a photo at 88 x 64, and publishers send it
 * at up to 8 MB and 8,000 pixels: 50 rows read several megabytes and decoded each photo at its full size. The result covers
 * 320 x 240, so a row stays sharp at twice the pixel density. It is never made larger than its source; the original is
 * returned when it cannot be read or is smaller already. Nothing is stored here: the readers below keep a bounded copy. */
const COVER = [320, 240] as const;
type SharpModule = typeof import('sharp').default;
let sharpModule: SharpModule | null | undefined;
/** The library keeps the last pictures it decoded, up to 50 MB outside the JavaScript heap (62 MB measured on 19 Dec 2026).
 * Each photo is read once here, so nothing in that cache is used again.
 * One picture is worked on by two threads, not by four: 40 kept photos took 20 % less processor time and 10 MB less, in the
 * same time (22 Dec 2026). */
export const keepNoDecodedPictures = (sharp: Pick<SharpModule, 'cache' | 'concurrency'>) => { sharp.cache(false); sharp.concurrency(2); };
// require(), not import(): the packaged server finds its packages through NODE_PATH (boot.cjs), which import() ignores.
/** The shipped picture library, or null where it could not be loaded. */
export const pictureCodec = () => {
  if (sharpModule === undefined) { try { sharpModule = createRequire(typeof __filename === 'string' ? __filename : import.meta.url)('sharp') as SharpModule; keepNoDecodedPictures(sharpModule); } catch { sharpModule = null; } }
  return sharpModule;
};
export async function smallPicture<T extends { bytes: Buffer; mime: string }>(picture: T, cover: readonly [number, number] = COVER): Promise<{ bytes: Buffer; mime: string }> {
  const sharp = pictureCodec();
  if (!sharp) return picture;
  try {
    const bytes = await sharp(picture.bytes, { limitInputPixels: 32_000_000, animated: false }).rotate()
      .resize(cover[0], cover[1], { fit: 'outside', withoutEnlargement: true }).webp({ quality: 76, effort: 3 }).toBuffer();
    return bytes.length < picture.bytes.length ? { bytes, mime: 'image/webp' } : picture;
  } catch { return picture; }
}

/** Thumbnails by key, the least recently used dropped first. */
export class SmallPictures {
  private readonly kept = new Map<string, { bytes: Buffer; mime: string }>();
  private readonly running = new Map<string, Promise<{ bytes: Buffer; mime: string }>>();
  private size = 0;
  constructor(private readonly maxBytes = 6 * 1024 * 1024, private readonly maxEntries = 400) {}
  get(key: string) { const found = this.kept.get(key); if (found) { this.kept.delete(key); this.kept.set(key, found); } return found; }
  /** The thumbnail for `key`, made once from `source`. A failed read is not kept. */
  async read(key: string, source: () => Promise<{ bytes: Buffer; mime: string }>): Promise<{ bytes: Buffer; mime: string }> {
    const found = this.get(key);
    if (found) return found;
    const running = this.running.get(key);
    if (running) return running;
    const job = source().then(picture => smallPicture(picture)).then(picture => { this.keep(key, picture); return picture; }).finally(() => { if (this.running.get(key) === job) this.running.delete(key); });
    this.running.set(key, job);
    return job;
  }
  private keep(key: string, picture: { bytes: Buffer; mime: string }) {
    const previous = this.kept.get(key);
    if (previous) { this.size -= previous.bytes.length; this.kept.delete(key); }
    if (picture.bytes.length > this.maxBytes / 8) return;
    this.kept.set(key, picture); this.size += picture.bytes.length;
    while (this.size > this.maxBytes || this.kept.size > this.maxEntries) { const [oldest, value] = this.kept.entries().next().value!; this.kept.delete(oldest); this.size -= value.bytes.length; }
  }
  snapshot() { return { entries: this.kept.size, bytes: this.size, running: this.running.size }; }
}
