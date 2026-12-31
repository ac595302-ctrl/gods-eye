import { ReaderFlights } from './readerFlights';
export type ReaderFetchedHtml = {
  expires: number;
  html: string;
  fetchedUrl: string;
  status: number;
  byteSize?: number;
};

export const MAX_READER_FETCHED_HTML_ENTRIES = 8;
export const MAX_READER_FETCHED_HTML_BYTES = 8 * 1024 * 1024;

const readerFetchedHtmlCache = new Map<string, ReaderFetchedHtml>();
// Only active fetches have an entry. A later fetch owns the cache write even if an older request finishes afterwards.
const htmlFetches = new Map<string, { latest: number; active: number }>();
let htmlFetchSequence = 0;
let readerFetchedHtmlCacheBytes = 0;
const readerBundleInFlight = new ReaderFlights();
let htmlExpiryTimer:ReturnType<typeof setTimeout>|undefined;
function scheduleHtmlExpiry(){
  clearTimeout(htmlExpiryTimer);htmlExpiryTimer=undefined;
  if(!readerFetchedHtmlCache.size)return;
  let next=Infinity;for(const value of readerFetchedHtmlCache.values())next=Math.min(next,value.expires);
  htmlExpiryTimer=setTimeout(()=>{htmlExpiryTimer=undefined;pruneReaderFetchedHtmlCache();scheduleHtmlExpiry();},Math.max(1,next-Date.now()));htmlExpiryTimer.unref?.();
}

export function normalizeReaderCacheKey(
  url: unknown,
  sourceUrl?: unknown,
  acceptLanguage?: unknown,
) {
  const normalize = (value: unknown) => {
    const raw = String(value || '').trim();
    if (!raw) return '';
    try {
      const parsed = new URL(raw);
      parsed.hash = '';
      return parsed.toString();
    } catch {
      return raw;
    }
  };
  const normalizeLanguage = (value: unknown) => {
    const raw = String(value || '').trim().toLowerCase();
    if (!raw) return 'default';
    return raw.split(',')[0]?.split(';')[0]?.trim() || 'default';
  };
  const primary = normalize(url);
  const secondary = normalize(sourceUrl);
  const language = normalizeLanguage(acceptLanguage);
  const urlKey = secondary && secondary !== primary ? `${primary}|${secondary}` : primary;
  return urlKey ? `${urlKey}|lang:${language}` : '';
}

export function rememberReaderFetchedHtml(key: string, entry: Omit<ReaderFetchedHtml, 'expires'>, ttlMs = 90_000) {
  if (!key || !entry.html) return;
  const byteSize = entry.byteSize ?? Buffer.byteLength(entry.html, 'utf8');
  if (byteSize > MAX_READER_FETCHED_HTML_BYTES) {
    removeReaderFetchedHtml(key);
    return;
  }
  const previous = readerFetchedHtmlCache.get(key);
  if (previous) readerFetchedHtmlCacheBytes -= previous.byteSize || Buffer.byteLength(previous.html, 'utf8');
  readerFetchedHtmlCache.set(key, { ...entry, byteSize, expires: Date.now() + ttlMs });
  readerFetchedHtmlCacheBytes += byteSize;
  pruneReaderFetchedHtmlCache();
  scheduleHtmlExpiry();
}

/** Begin a publisher read. A refresh also removes the old bytes so its source-frame fallback cannot reuse them. */
export function beginReaderFetchedHtmlFetch(key: string, refresh = false) {
  const state = htmlFetches.get(key) || { latest: 0, active: 0 };
  const sequence = ++htmlFetchSequence;
  state.latest = sequence;
  state.active += 1;
  htmlFetches.set(key, state);
  if (refresh) removeReaderFetchedHtml(key);
  let released = false;
  return {
    remember(entry: Omit<ReaderFetchedHtml, 'expires'>) {
      if (!released && htmlFetches.get(key) === state && state.latest === sequence) rememberReaderFetchedHtml(key, entry);
    },
    release() {
      if (released) return;
      released = true;
      state.active -= 1;
      if (!state.active && htmlFetches.get(key) === state) htmlFetches.delete(key);
    },
  };
}

export function recallReaderFetchedHtml(key: string) {
  const cached = readerFetchedHtmlCache.get(key);
  if (!cached || cached.expires < Date.now()) {
    if (cached) removeReaderFetchedHtml(key);
    return null;
  }
  readerFetchedHtmlCache.delete(key);
  readerFetchedHtmlCache.set(key, cached);
  return cached;
}

function removeReaderFetchedHtml(key: string) {
  const entry = readerFetchedHtmlCache.get(key);
  if (!entry) return;
  readerFetchedHtmlCache.delete(key);
  readerFetchedHtmlCacheBytes -= entry.byteSize || Buffer.byteLength(entry.html, 'utf8');
  scheduleHtmlExpiry();
}

function pruneReaderFetchedHtmlCache() {
  const now = Date.now();
  for (const [key, entry] of readerFetchedHtmlCache) {
    if (entry.expires < now) removeReaderFetchedHtml(key);
  }
  while (
    readerFetchedHtmlCache.size > MAX_READER_FETCHED_HTML_ENTRIES
    || readerFetchedHtmlCacheBytes > MAX_READER_FETCHED_HTML_BYTES
  ) {
    const oldestKey = readerFetchedHtmlCache.keys().next().value as string | undefined;
    if (!oldestKey) break;
    removeReaderFetchedHtml(oldestKey);
  }
}

export async function coalesceReaderBundle<T>(key: string, task: (signal:AbortSignal) => Promise<T>, signal?:AbortSignal): Promise<T> {
  return readerBundleInFlight.run(key,task,signal);
}

const readerParseInFlight = new Map<string, Promise<unknown>>();

export async function coalesceReaderParse<T>(key: string, task: () => Promise<T>): Promise<T> {
  if (!key) {
    throw new Error('Reader cache key is required');
  }
  const existing = readerParseInFlight.get(key);
  if (existing) return existing as Promise<T>;
  const promise = task().finally(() => {
    readerParseInFlight.delete(key);
  });
  readerParseInFlight.set(key, promise);
  return promise;
}

export function clearReaderFetchCachesForTests() {
  readerFetchedHtmlCache.clear();
  readerFetchedHtmlCacheBytes = 0;
  clearTimeout(htmlExpiryTimer);htmlExpiryTimer=undefined;
  readerBundleInFlight.clear();
  readerParseInFlight.clear();
  htmlFetches.clear();
}

export function getReaderFetchCacheStatsForTests() {
  return {
    htmlEntries: readerFetchedHtmlCache.size,
    htmlBytes: readerFetchedHtmlCacheBytes,
    bundleInFlight: readerBundleInFlight.size,
    parseInFlight: readerParseInFlight.size,
  };
}
