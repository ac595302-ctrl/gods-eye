import fs from 'node:fs';
import path from 'node:path';
import { readBoundedResponseBody } from '../../../../platform/network/server/boundedResponseBody';

/** Station logos for Global Feed radio (owner, 4 Dec 2026: every listed station must show its logo).
 *
 * Disposition: a bounded, rebuildable provider cache owned by the radio routes, not a research store. It keeps the logo
 * bytes of stations the operator has listed, so each logo is fetched from the station once a day and the browser loads
 * it from this app (no third-party image requests from the page, no mixed-content or broken images). Identity: the Radio
 * Browser station UUID. Bounds: 1,500 entries and 24 MB; a found logo is kept 24 hours, a station without one 6 hours.
 * Invalidation and recovery: entries expire and are fetched again; nothing is migrated or backed up.
 *
 * Where it is kept (12 Dec 2026: Radio was slow on every launch, and the bytes sat in memory): with a folder, each logo
 * is one file named by its station UUID and memory holds only the index (about 100 bytes a station), saved two seconds
 * after a change. A damaged index starts empty; files the index does not name are removed when it is read; a missing
 * file is checked again. Without a folder (tests), the bytes stay in memory as before.
 *
 * Where a logo comes from, in order: the directory's favicon, then the station homepage's apple-touch-icon or declared
 * icons, then the homepage origin's /apple-touch-icon.png and /favicon.ico. When the homepage is one station's page on a
 * network's site, that page's own square share image comes first: the site's icons belong to the network. A raster
 * image smaller than 32 px is not a logo for a 44 px card. The image type is read from the bytes, not from the
 * server's header.
 *
 * Accuracy: a directory, player or social site's icon is not the station's logo, so the site icons of shared platforms
 * are refused and their pages are not read; a platform's placeholder for "no icon set" is refused too. A station with
 * no logo left is not listed. */

export type LogoFetch = (url: string, init: RequestInit, options: { timeoutMs: number; maxRedirects: number; signal?: AbortSignal }) => Promise<{ response: Response; finalUrl?: string }>;
export type StationLogo = { mime: string; bytes: Buffer };
export type StationLogoInfo = { mime: string; size: number };
export type LogoSource = { id: string; favicon: string; homepage: string };

const USER_AGENT = 'GodsEye-desktop/1.0 (news reader; radio station logo)';
const FOUND_TTL_MS = 24 * 60 * 60_000, NONE_TTL_MS = 6 * 60 * 60_000;
/** Only for a clearly labelled saved listing: a formerly verified image may be reused for seven days. */
const RETAINED_TTL_MS = 7 * 24 * 60 * 60_000;
const ENTRY_LIMIT = 1_500, BYTE_LIMIT = 24 * 1024 * 1024;
// 16 checks at a time, not 8 (12 Dec 2026): a cold list of 80 stations, each up to six requests to its own site, took
// many seconds at 8. Each check reads at most 400 KB, so 16 hold at most 6.4 MB at once.
const IMAGE_BYTES = 400_000, PAGE_BYTES = 400_000, MIN_SIDE = 32, CONCURRENCY = 16;
const STATION_ID = /^[0-9a-f-]{36}$/i, INDEX_FILE = 'index.json', INDEX_SAVE_MS = 2_000;
const LOGO_TYPES = new Set(['image/png', 'image/gif', 'image/jpeg', 'image/webp', 'image/x-icon', 'image/svg+xml']);

const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u16le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u32be = (b: Uint8Array, i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const ascii = (b: Uint8Array, start: number, end: number) => String.fromCharCode(...b.subarray(start, end));

/** The image's type and size from its first bytes (PNG, GIF, JPEG, WebP, ICO, SVG). Null when it is not an image. */
export function sniffImage(bytes: Uint8Array): { mime: string; width: number; height: number } | null {
  if (bytes.length >= 24 && bytes[0] === 0x89 && ascii(bytes, 1, 4) === 'PNG') return { mime: 'image/png', width: u32be(bytes, 16), height: u32be(bytes, 20) };
  if (bytes.length >= 10 && ascii(bytes, 0, 4) === 'GIF8') return { mime: 'image/gif', width: u16le(bytes, 6), height: u16le(bytes, 8) };
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    for (let i = 2; i + 9 < bytes.length;) {
      if (bytes[i] !== 0xff) { i += 1; continue; }
      const marker = bytes[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { mime: 'image/jpeg', width: u16be(bytes, i + 7), height: u16be(bytes, i + 5) };
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      i += 2 + u16be(bytes, i + 2);
    }
    return null;
  }
  if (bytes.length >= 30 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') {
    const chunk = ascii(bytes, 12, 16);
    if (chunk === 'VP8 ') return { mime: 'image/webp', width: u16le(bytes, 26) & 0x3fff, height: u16le(bytes, 28) & 0x3fff };
    if (chunk === 'VP8L') return { mime: 'image/webp', width: 1 + (((bytes[22] & 0x3f) << 8) | bytes[21]), height: 1 + (((bytes[24] & 0x0f) << 10) | (bytes[23] << 2) | ((bytes[22] & 0xc0) >> 6)) };
    if (chunk === 'VP8X') return { mime: 'image/webp', width: 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)), height: 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)) };
    return null;
  }
  if (bytes.length >= 22 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0) {
    const count = u16le(bytes, 4);
    let side = 0;
    for (let n = 0; n < count && 6 + n * 16 + 1 < bytes.length; n += 1) side = Math.max(side, Math.min(bytes[6 + n * 16] || 256, bytes[7 + n * 16] || 256));
    return count ? { mime: 'image/x-icon', width: side, height: side } : null;
  }
  const head = new TextDecoder().decode(bytes.subarray(0, 512)).trimStart().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return { mime: 'image/svg+xml', width: 0, height: 0 };
  return null;
}

const usable = (image: { mime: string; width: number; height: number } | null, squareOnly = false) =>
  Boolean(image && (image.mime === 'image/svg+xml' || (Math.min(image.width, image.height) >= MIN_SIDE
    && (!squareOnly || (image.width / image.height >= 0.75 && image.width / image.height <= 1.34)))));

/** Sites that list, play or host many stations. Their own icon is not a station's logo, and their pages are not read. */
const SHARED_HOSTS = ['tunein.com', 'radiotime.com', 'iheart.com', 'radio.net', 'radio.de', 'radio.fr', 'radio.at', 'radio.it', 'radio.es',
  'radio.pt', 'radio.pl', 'mytuner-radio.com', 'streema.com', 'onlineradiobox.com', 'radio.garden', 'zeno.fm', 'radiojar.com', 'live365.com',
  'laut.fm', 'shoutcast.com', 'mixlr.com', 'radio-browser.info', 'facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'youtube.com',
  'youtu.be', 'tiktok.com', 'linktr.ee', 'soundcloud.com', 'spotify.com', 'wordpress.com', 'blogspot.com', 'wixsite.com'];
export const sharedPlatform = (url: string) => {
  try { const host = new URL(url).hostname.toLowerCase(); return SHARED_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`)); } catch { return true; }
};
/** The site-wide icon at a site's root, as opposed to an image of one station. */
const siteIcon = (url: string) => { try { return /^\/(favicon|apple-touch-icon)[^/]*$/i.test(new URL(url).pathname); } catch { return false; } };
/** What a platform shows when the site set no icon of its own (WordPress's "W"). */
export const placeholderIcon = (url: string) => /\/wp-includes\/images\/w-logo|\/\/s\.w\.org\//i.test(url);
/** A homepage that is one page of a site (a station's page on a network's site), not the site's front page. */
const deepPage = (url: string) => { try { return !/^\/(index\.\w+|[a-z]{2}(-[a-z]{2})?\/?)?$/i.test(new URL(url).pathname.replace(/\/+$/, '/') || '/'); } catch { return false; } };
const attribute = (tag: string, name: string) =>
  tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))?.slice(1).find((value) => value !== undefined) || '';

/** The page's own share image (og:image), used only for a station's page on a network's site. */
export function shareImage(html: string, base: string): string {
  for (const tag of html.slice(0, PAGE_BYTES).match(/<meta\b[^>]*>/gi) || []) {
    if (!/^og:image(:secure_url)?$/i.test(attribute(tag, 'property') || attribute(tag, 'name'))) continue;
    try { const url = new URL(attribute(tag, 'content').trim(), base).toString(); if (/^https?:/.test(url)) return url; } catch { /* next */ }
  }
  return '';
}

/** Icon addresses a homepage declares, best first: apple-touch-icon, then icons by declared size (or SVG). */
export function declaredIcons(html: string, base: string): string[] {
  const found: { url: string; rank: number }[] = [];
  for (const tag of html.slice(0, PAGE_BYTES).match(/<link\b[^>]*>/gi) || []) {
    const attr = (name: string) => attribute(tag, name);
    const rel = attr('rel').toLowerCase(), href = attr('href').trim();
    if (!href || !/\bicon\b|apple-touch-icon/.test(rel)) continue;
    let url: string;
    try { url = new URL(href, base).toString(); } catch { continue; }
    if (!/^https?:/.test(url)) continue;
    const size = Math.max(0, ...attr('sizes').split(/\s+/).map((value) => Number(value.split('x')[0]) || 0));
    const rank = rel.includes('apple-touch-icon') ? 1_000 + size : attr('type').includes('svg') || /\.svg(\?|$)/i.test(url) ? 900 : size;
    found.push({ url, rank });
  }
  return [...new Map(found.sort((a, b) => b.rank - a.rank).map((item) => [item.url, item.url])).values()].slice(0, 3);
}

const httpUrl = (value: string) => { try { const url = new URL(value); return /^https?:$/.test(url.protocol) ? url.toString() : ''; } catch { return ''; } };

/** The start of a page, up to `maxBytes`. Icons are declared in the head, so a long page is read to the limit and the
 * rest is dropped; at the deadline the part that arrived is used. (18 Dec 2026: a homepage over the limit counted as
 * unreadable, so its declared icons were never tried and a site whose /favicon.ico is refused got no mark.) */
export async function readPageStart(response: Response, maxBytes: number, timeoutMs: number): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let total = 0, timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), timeoutMs); });
  try {
    while (total < maxBytes) {
      const next = await Promise.race([reader.read(), deadline]);
      if (next === 'late' || next.done || !next.value) break;
      const part = next.value.subarray(0, maxBytes - total);
      chunks.push(part); total += part.byteLength;
    }
  } finally { clearTimeout(timer); void reader.cancel().catch(() => undefined); }
  const start = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) { start.set(chunk, at); at += chunk.byteLength; }
  return start;
}

export function createStationLogos(deps: { fetch: LogoFetch; now?: () => number; folder?: string }) {
  const now = deps.now || Date.now, folder = deps.folder;
  /** A file holds the bytes unless `bytes` is set (no folder, an ID that is not a UUID, or a failed write). */
  type Kept = { at: number; mime: string | null; size: number; bytes?: Buffer };
  const kept = new Map<string, Kept>();
  const pending = new Map<string, Promise<StationLogo | null>>();
  let bytesKept = 0, running = 0, loaded = !folder, saveTimer: ReturnType<typeof setTimeout> | undefined;
  const waiting: (() => void)[] = [];
  const slot = async () => { if (running >= CONCURRENCY) await new Promise<void>((resolve) => waiting.push(resolve)); running += 1; };
  const release = () => { running -= 1; waiting.shift()?.(); };
  const fileOf = (id: string) => path.join(folder!, id);
  const onDisk = (id: string, entry: Kept) => Boolean(folder && entry.mime && !entry.bytes && STATION_ID.test(id));

  /** Reads the saved index once, on first use. */
  const load = () => {
    if (loaded) return;
    loaded = true;
    try {
      const saved = JSON.parse(fs.readFileSync(fileOf(INDEX_FILE), 'utf8')) as { entries?: unknown };
      for (const row of Array.isArray(saved.entries) ? saved.entries.slice(-ENTRY_LIMIT) : []) {
        const { id, at, mime, size } = (row || {}) as Record<string, unknown>;
        if (typeof id !== 'string' || !STATION_ID.test(id) || typeof at !== 'number' || !Number.isFinite(at)) continue;
        if (mime === null) { kept.set(id, { at, mime: null, size: 0 }); continue; }
        if (typeof mime !== 'string' || !LOGO_TYPES.has(mime) || !Number.isSafeInteger(size) || (size as number) < 1 || (size as number) > IMAGE_BYTES) continue;
        kept.set(id, { at, mime, size: size as number });
        bytesKept += size as number;
      }
    } catch { /* first use, or a damaged index: start empty */ }
    try {
      // Leftovers: a write the app quit during, or a logo dropped before its index was saved.
      for (const name of fs.readdirSync(folder!)) if (name !== INDEX_FILE && !kept.get(name)?.mime) fs.rmSync(fileOf(name), { force: true });
    } catch { /* no folder yet */ }
  };
  const save = () => {
    saveTimer = undefined;
    try {
      const entries = [...kept].filter(([id, entry]) => STATION_ID.test(id) && (!entry.mime || onDisk(id, entry)))
        .map(([id, entry]) => ({ id, at: entry.at, mime: entry.mime, size: entry.size }));
      fs.mkdirSync(folder!, { recursive: true, mode: 0o700 });
      fs.writeFileSync(fileOf(INDEX_FILE + '.tmp'), JSON.stringify({ version: 1, entries }), { mode: 0o600 });
      fs.renameSync(fileOf(INDEX_FILE + '.tmp'), fileOf(INDEX_FILE));
    } catch { /* kept in memory until the next change */ }
  };
  const scheduleSave = () => {
    if (!folder || saveTimer) return;
    saveTimer = setTimeout(save, INDEX_SAVE_MS);
    saveTimer.unref?.();
  };
  const drop = (id: string) => {
    const entry = kept.get(id);
    if (!entry) return;
    kept.delete(id);
    if (entry.mime) bytesKept -= entry.size;
    if (onDisk(id, entry)) { try { fs.rmSync(fileOf(id), { force: true }); } catch { /* removed when the index is next read */ } }
  };
  const remember = (id: string, logo: StationLogo | null) => {
    load();
    const previous = kept.get(id);
    if (previous) { kept.delete(id); if (previous.mime) bytesKept -= previous.size; }
    const entry: Kept = { at: now(), mime: logo?.mime || null, size: logo?.bytes.length || 0 };
    if (logo) {
      let written = false;
      if (folder && STATION_ID.test(id)) {
        try {
          fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
          fs.writeFileSync(fileOf(id + '.tmp'), logo.bytes, { mode: 0o600 });
          fs.renameSync(fileOf(id + '.tmp'), fileOf(id));
          written = true;
        } catch { /* a full disk: this one stays in memory */ }
      }
      if (!written) entry.bytes = logo.bytes;
      bytesKept += entry.size;
    } else if (previous && onDisk(id, previous)) {
      try { fs.rmSync(fileOf(id), { force: true }); } catch { /* removed when the index is next read */ }
    }
    kept.set(id, entry);
    for (const key of kept.keys()) {
      if (kept.size <= ENTRY_LIMIT && bytesKept <= BYTE_LIMIT) break;
      drop(key);
    }
    scheduleSave();
  };
  type Candidate = { url: string; squareOnly?: boolean };
  const image = async ({ url, squareOnly = false }: Candidate): Promise<StationLogo | null> => {
    if (placeholderIcon(url) || (sharedPlatform(url) && siteIcon(url))) return null;
    try {
      const { response, finalUrl } = await deps.fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'image/avif,image/webp,image/png,image/svg+xml,image/*;q=0.8' } }, { timeoutMs: 4_000, maxRedirects: 3 });
      const landed = finalUrl || url;
      if (!response.ok || placeholderIcon(landed) || (sharedPlatform(landed) && siteIcon(landed))) { void response.body?.cancel().catch(() => undefined); return null; }
      const bytes = new Uint8Array(await readBoundedResponseBody(response, IMAGE_BYTES, { timeoutMs: 4_000 }));
      const sniffed = sniffImage(bytes);
      return usable(sniffed, squareOnly) ? { mime: sniffed!.mime, bytes: Buffer.from(bytes) } : null;
    } catch { return null; }
  };
  const homepageIcons = async (homepage: string): Promise<Candidate[]> => {
    if (sharedPlatform(homepage)) return [];
    try {
      const { response, finalUrl } = await deps.fetch(homepage, { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml' } }, { timeoutMs: 4_000, maxRedirects: 3 });
      const page = finalUrl || homepage;
      if (sharedPlatform(page)) { void response.body?.cancel().catch(() => undefined); return []; }
      const origin = new URL(page).origin;
      const fallbacks: Candidate[] = [{ url: `${origin}/apple-touch-icon.png` }, { url: `${origin}/favicon.ico` }];
      if (!response.ok || !(response.headers.get('content-type') || '').includes('html')) { void response.body?.cancel().catch(() => undefined); return fallbacks; }
      const html = new TextDecoder().decode(await readPageStart(response, PAGE_BYTES, 4_000));
      const share = deepPage(page) ? shareImage(html, page) : '';
      return [...(share ? [{ url: share, squareOnly: true }] : []), ...declaredIcons(html, page).map((url) => ({ url })), ...fallbacks];
    } catch {
      try { return [{ url: `${new URL(homepage).origin}/favicon.ico` }]; } catch { return []; }
    }
  };
  const resolveNow = async (station: LogoSource): Promise<StationLogo | null> => {
    await slot();
    try {
      const favicon = httpUrl(station.favicon);
      if (favicon) { const logo = await image({ url: favicon }); if (logo) return logo; }
      const homepage = httpUrl(station.homepage);
      if (!homepage) return null;
      for (const candidate of (await homepageIcons(homepage)).filter((item) => item.url !== favicon).slice(0, 4)) {
        const logo = await image(candidate);
        if (logo) return logo;
      }
      return null;
    } finally { release(); }
  };

  /** The kept logo's type and size, null when the station has none, or undefined when it has not been checked (or the
   * check expired). Reads no bytes. */
  const peek = (id: string): StationLogoInfo | null | undefined => {
    load();
    const entry = kept.get(id);
    if (!entry) return undefined;
    if (now() - entry.at > (entry.mime ? FOUND_TTL_MS : NONE_TTL_MS)) return undefined;
    return entry.mime ? { mime: entry.mime, size: entry.size } : null;
  };
  /** The kept logo's bytes. A file that is missing or changed size is forgotten, so the station is checked again. */
  const read = async (id: string): Promise<StationLogo | null> => {
    const info = peek(id), entry = kept.get(id);
    if (!info || !entry) return null;
    if (entry.bytes) return { mime: info.mime, bytes: entry.bytes };
    try {
      const bytes = await fs.promises.readFile(fileOf(id));
      if (bytes.length === entry.size) return { mime: info.mime, bytes };
    } catch { /* forgotten below */ }
    if (kept.get(id) === entry) drop(id);
    return null;
  };
  /** Never fetch or replace an image while recovering a saved listing. */
  const readRetained = async (id: string): Promise<StationLogo | null> => {
    load();
    const entry = kept.get(id);
    if (!entry?.mime || entry.at > now() || now() - entry.at > RETAINED_TTL_MS) return null;
    if (entry.bytes) return { mime: entry.mime, bytes: entry.bytes };
    try {
      const bytes = await fs.promises.readFile(fileOf(id));
      if (bytes.length === entry.size) return { mime: entry.mime, bytes };
    } catch { /* missing file */ }
    if (kept.get(id) === entry) drop(id);
    return null;
  };
  /** One check per station at a time, shared by every caller. A station checked before answers without a request. */
  const check = (station: LogoSource): Promise<StationLogoInfo | null> => {
    const known = peek(station.id);
    if (known !== undefined) return Promise.resolve(known);
    let inflight = pending.get(station.id);
    if (!inflight) {
      inflight = resolveNow(station).then((logo) => { remember(station.id, logo); return logo; }).finally(() => pending.delete(station.id));
      pending.set(station.id, inflight);
    }
    return inflight.then((logo) => logo && { mime: logo.mime, size: logo.bytes.length });
  };
  /** The station's logo with its bytes, checking it first when needed. */
  const resolve = async (station: LogoSource): Promise<StationLogo | null> => (await check(station)) ? read(station.id) : null;
  return { peek, read, readRetained, check, resolve, size: () => ({ entries: kept.size, bytes: bytesKept }), flush: () => { if (saveTimer) { clearTimeout(saveTimer); save(); } } };
}
