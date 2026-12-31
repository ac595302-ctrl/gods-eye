import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FetchUrl } from './datasetStore';

/** Place photos from Wikimedia Commons, kept on disk for the World Map place card (rebuildable projection: the place
 * record in Unified Memory names the file; this cache holds one sized copy and the file's licence and author as
 * Commons states them). One standard Commons thumbnail width (960 px, enough for the card on a 2x display; 1920 px for
 * wide banners); at most
 * `maxBytes` on disk, the least recently shown copies removed first. A file that cannot be fetched is not asked for
 * again for a day. Nothing here calls a model. */

export interface PlaceImageMeta {
  file: string; key: string; mime: string; width: number; height: number; bytes: number; fetchedAt: string;
  licence: string | null; licenceUrl: string | null; artist: string | null; credit: string | null; attributionRequired: boolean; pageUrl: string | null;
}
/** `transient`: the server was busy or slow (429, 5xx, a timeout); asked again after TRANSIENT_MS, not a day. */
export type PlaceImageResult = { state: 'ready'; meta: PlaceImageMeta } | { state: 'failed'; reason: string; retryAfter: string; transient?: boolean };

const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const THUMB_WIDTH = 960, WIDE_WIDTH = 1920, MAX_IMAGE_BYTES = 3 * 1024 * 1024, RETRY_MS = 24 * 60 * 60_000, TRANSIENT_MS = 15 * 60_000;
// Rate limits and outages are not facts about the file (705 of 713 prefetch failures were 429s, 28 Nov 2026).
const TRANSIENT = /\b(429|5\d\d)\b|timed out/i;
const ACCEPTED = /^image\/(jpeg|png|webp)$/;
export const PLACE_IMAGE_USER_AGENT = 'GodsEyeDesktop/1.0 (local research app; place imagery)';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
/** Commons gives author and credit as HTML: plain text, entities decoded, at most 160 characters. */
export function plainCommonsText(html: unknown) {
  if (typeof html !== 'string') return null;
  const text = html.replace(/<[^>]*>/g, ' ').replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (whole, name: string) => {
    if (name[0] === '#') { const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1)); return Number.isFinite(code) ? String.fromCodePoint(code) : whole; }
    return ENTITIES[name.toLowerCase()] ?? whole;
  }).replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, 160) : null;
}

export const placeImageKey = (file: string) => createHash('sha1').update(file).digest('hex').slice(0, 20);

type CommonsInfo = { thumburl?: string; thumbwidth?: number; thumbheight?: number; url?: string; width?: number; height?: number; mime?: string; descriptionurl?: string;
  extmetadata?: Record<string, { value?: unknown } | undefined> };
const LOOKUP_BATCH = 50;

export class PlaceImageCache {
  private inFlight = new Map<string, Promise<PlaceImageResult>>();
  /** Details looked up ahead by `prepare`, used once by the fetch that follows (bounded). */
  private ahead = new Map<string, CommonsInfo | null>();
  constructor(private readonly options: { directory: string; fetchUrl: FetchUrl; maxBytes?: number }) {}

  private paths(key: string) { return { meta: path.join(this.options.directory, `${key}.json`), bytes: path.join(this.options.directory, `${key}.img`), failed: path.join(this.options.directory, `${key}.failed.json`) }; }

  /** The kept copy, if any; showing it marks it recently used. */
  cached(file: string): PlaceImageMeta | null {
    const where = this.paths(placeImageKey(file));
    try {
      const meta = JSON.parse(fs.readFileSync(where.meta, 'utf8')) as PlaceImageMeta;
      if (meta.file !== file || !fs.existsSync(where.bytes)) return null;
      const now = new Date(); fs.utimesSync(where.meta, now, now);
      return meta;
    } catch { return null; }
  }

  bytesPath(key: string) {
    if (!/^[0-9a-f]{20}$/.test(key)) return null;
    const where = this.paths(key);
    try { const meta = JSON.parse(fs.readFileSync(where.meta, 'utf8')) as PlaceImageMeta; return fs.existsSync(where.bytes) ? { path: where.bytes, mime: meta.mime } : null; } catch { return null; }
  }

  /** The kept copy, or one fetched now (one request for the file's details, one for the sized image). Concurrent asks
   * for one file share a single fetch. */
  ensure(file: string, signal?: AbortSignal): Promise<PlaceImageResult> {
    const held = this.cached(file);
    if (held) return Promise.resolve({ state: 'ready', meta: held });
    const key = placeImageKey(file), where = this.paths(key);
    try {
      const failed = JSON.parse(fs.readFileSync(where.failed, 'utf8')) as { reason: string; retryAfter: string; transient?: boolean };
      // A busy-server failure blocks for TRANSIENT_MS from when it happened (older markers kept a full day).
      const transient = failed.transient ?? TRANSIENT.test(failed.reason);
      const until = transient ? Math.min(Date.parse(failed.retryAfter), Date.parse(failed.retryAfter) - (failed.transient ? TRANSIENT_MS : RETRY_MS) + TRANSIENT_MS) : Date.parse(failed.retryAfter);
      if (until > Date.now()) return Promise.resolve({ state: 'failed', reason: failed.reason, retryAfter: new Date(until).toISOString(), ...(transient ? { transient: true } : {}) });
    } catch { /* not failed before */ }
    const running = this.inFlight.get(key);
    if (running) return running;
    const work = this.fetchOne(file, key, signal).catch((error: unknown): PlaceImageResult => {
      const reason = error instanceof Error ? error.message.slice(0, 200) : 'The image could not be fetched.';
      // A cancelled request is not a failure of the file.
      if (signal?.aborted) return { state: 'failed', reason, retryAfter: new Date().toISOString() };
      const transient = TRANSIENT.test(reason), asked = (error as { retryAfterMs?: number } | null)?.retryAfterMs ?? 0;
      const entry = { reason, retryAfter: new Date(Date.now() + (transient ? Math.max(TRANSIENT_MS, asked) : RETRY_MS)).toISOString(), ...(transient ? { transient: true } : {}) };
      try { fs.mkdirSync(this.options.directory, { recursive: true }); fs.writeFileSync(where.failed, JSON.stringify(entry)); } catch { /* best effort */ }
      return { state: 'failed', ...entry };
    }).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, work);
    return work;
  }

  /** Details for up to 50 files in one Commons request, kept for the fetches that follow. The prefetch asks this way:
   * one request per file was refused (429) after about ten (native, 28 Nov 2026). Nothing is asked when the first file's
   * details are already held. `null`, or the time to wait when Commons is busy. */
  async prepare(files: string[], signal?: AbortSignal): Promise<{ retryAfter: string } | null> {
    if (!files.length || this.ahead.has(files[0])) return null;
    const wanted = [...new Set(files)].filter(file => !this.ahead.has(file) && !this.cached(file)).slice(0, LOOKUP_BATCH);
    if (!wanted.length) return null;
    try {
      const found = await this.lookup(wanted, signal);
      if (this.ahead.size > 4 * LOOKUP_BATCH) this.ahead.clear();
      for (const [file, info] of found) this.ahead.set(file, info);
      return null;
    } catch (error) {
      const reason = error instanceof Error ? error.message : '';
      if (signal?.aborted || !TRANSIENT.test(reason)) return null; // each file is then asked for on its own
      return { retryAfter: new Date(Date.now() + Math.max(TRANSIENT_MS, (error as { retryAfterMs?: number }).retryAfterMs ?? 0)).toISOString() };
    }
  }

  /** Commons' details for these files (at most 50): a file Commons does not have maps to null; a file left out of the
   * answer is not in the map. */
  private async lookup(files: string[], signal?: AbortSignal): Promise<Map<string, CommonsInfo | null>> {
    const body = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: String(THUMB_WIDTH),
      iiextmetadatafilter: 'LicenseShortName|LicenseUrl|Artist|Credit|AttributionRequired', titles: files.map(file => `File:${file}`).join('|') });
    const answer = await this.options.fetchUrl(COMMONS_API, { method: 'POST', headers: { 'User-Agent': PLACE_IMAGE_USER_AGENT, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body },
      { timeoutMs: 15_000, signal });
    if (!answer.ok) {
      const wait = Number(answer.headers.get('retry-after'));
      throw Object.assign(Error(`Wikimedia Commons answered ${answer.status}.`), { retryAfterMs: Number.isFinite(wait) && wait > 0 ? Math.min(wait, 86_400) * 1000 : undefined });
    }
    const query = (await answer.json() as any)?.query || {};
    const pages: any[] = Array.isArray(query.pages) ? query.pages : [];
    const renamed = new Map<string, string>((Array.isArray(query.normalized) ? query.normalized : []).map((entry: any) => [String(entry.from), String(entry.to)]));
    const byTitle = new Map<string, any>(pages.map(page => [String(page.title), page]));
    const found = new Map<string, CommonsInfo | null>();
    for (const file of files) {
      const title = `File:${file}`;
      const page = byTitle.get(renamed.get(title) ?? title) ?? (files.length === 1 && pages.length === 1 ? pages[0] : undefined);
      if (page?.imageinfo?.[0]) found.set(file, page.imageinfo[0]);
      else if (page && (page.missing || page.invalid)) found.set(file, null);
    }
    return found;
  }

  private async fetchOne(file: string, key: string, signal?: AbortSignal): Promise<PlaceImageResult> {
    let info = this.ahead.get(file);
    this.ahead.delete(file);
    if (info === undefined) info = (await this.lookup([file], signal)).get(file);
    if (!info?.thumburl) throw Error('Wikimedia Commons has no image for this file.');
    const metadata = info.extmetadata || {};
    // A wide banner (Wikivoyage banners are 7:1, about 2100 x 300) needs more width for a sharp crop: 1920 px, or the
    // original when it is not wider than that. Other pictures use the 960 px copy.
    const originalWidth = Number(info.width) || 0, originalHeight = Number(info.height) || 0;
    const wide = originalHeight > 0 && originalWidth / originalHeight >= 2.2;
    let source = String(info.thumburl), width = Number(info.thumbwidth) || 0, height = Number(info.thumbheight) || 0;
    if (wide && originalWidth > 960) {
      if (originalWidth <= WIDE_WIDTH && typeof info.url === 'string' && ACCEPTED.test(String(info.mime || ''))) { source = info.url; width = originalWidth; height = originalHeight; }
      else if (/\/960px-/.test(source)) { source = source.replace(/\/960px-/, `/${WIDE_WIDTH}px-`); width = WIDE_WIDTH; height = Math.round(originalHeight * WIDE_WIDTH / originalWidth); }
    }
    const image = await this.options.fetchUrl(source, { headers: { 'User-Agent': PLACE_IMAGE_USER_AGENT, Accept: 'image/*' } }, { timeoutMs: 15_000, signal });
    if (!image.ok) throw Error(`The image server answered ${image.status}.`);
    const mime = String(image.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!ACCEPTED.test(mime)) throw Error(`Not a supported image (${mime || 'no type'}).`);
    const bytes = Buffer.from(await image.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw Error('The image is empty or larger than 3 MB.');
    const where = this.paths(key);
    fs.mkdirSync(this.options.directory, { recursive: true });
    const meta: PlaceImageMeta = { file, key, mime, width, height, bytes: bytes.length, fetchedAt: new Date().toISOString(),
      licence: plainCommonsText(metadata.LicenseShortName?.value), licenceUrl: typeof metadata.LicenseUrl?.value === 'string' ? metadata.LicenseUrl.value.slice(0, 300) : null,
      artist: plainCommonsText(metadata.Artist?.value), credit: plainCommonsText(metadata.Credit?.value),
      attributionRequired: String(metadata.AttributionRequired?.value || '').toLowerCase() !== 'false', pageUrl: typeof info.descriptionurl === 'string' ? info.descriptionurl : null };
    const incoming = `${where.bytes}.incoming-${process.pid}`;
    fs.writeFileSync(incoming, bytes);
    fs.renameSync(incoming, where.bytes);
    fs.writeFileSync(where.meta, JSON.stringify(meta));
    fs.rmSync(where.failed, { force: true });
    this.prune();
    return { state: 'ready', meta };
  }

  /** Least recently shown copies go first once the cache passes its bound. */
  prune() {
    const max = this.options.maxBytes ?? 400 * 1024 * 1024;
    let entries: Array<{ key: string; used: number; bytes: number }> = [];
    try {
      entries = fs.readdirSync(this.options.directory).filter(name => /^[0-9a-f]{20}\.json$/.test(name)).map(name => {
        const key = name.slice(0, 20), where = this.paths(key);
        try { return { key, used: fs.statSync(where.meta).mtimeMs, bytes: fs.statSync(where.bytes).size }; } catch { return { key, used: 0, bytes: 0 }; }
      });
    } catch { return; }
    let total = entries.reduce((sum, entry) => sum + entry.bytes, 0);
    for (const entry of entries.sort((a, b) => a.used - b.used)) {
      if (total <= max) break;
      const where = this.paths(entry.key);
      fs.rmSync(where.bytes, { force: true }); fs.rmSync(where.meta, { force: true });
      total -= entry.bytes;
    }
  }

  usage() {
    try { return fs.readdirSync(this.options.directory).filter(name => name.endsWith('.img')).reduce((sum, name) => sum + fs.statSync(path.join(this.options.directory, name)).size, 0); } catch { return 0; }
  }
}
