import { buildReaderRequestPayload, normalizeReaderSourceUrl } from './readerSourceUrl';
import { abortable } from './abortable';
import { warmReaderModule } from '../features/article-reader/runtime/readerModule';

export type ReaderPrefetchArticle = {
  link?: string;
  url?: string;
  href?: string;
  sourceUrl?: string;
  title?: string;
  source?: string;
  sourceType?: string;
  /** 'unified-memory' when the snippet is the text retained in Memory (F-100). */
  snippetOrigin?: string;
  contentSnippet?: string;
  description?: string;
  summary?: string;
  excerpt?: string;
  tacticalContext?: string;
  category?: string;
  leagueId?: string;
  apiUrl?: string;
};

export type ReaderBundlePayload = {
  /** Temporary local transport error. Never a publisher decision or a cache entry. */
  serviceUnavailable?: true;
  parsed?: unknown;
  frame?: unknown;
  blocked?: boolean;
  [key: string]: unknown;
};

export const READER_PREFETCH_DWELL_MS = 180;
export const READER_BUNDLE_TIMEOUT_MS = 28_000;
export const MAX_READER_BUNDLE_CACHE_ENTRIES = 12;
export const MAX_READER_BUNDLE_CACHE_BYTES = 8 * 1024 * 1024;
export const READER_BUNDLE_CACHE_TTL_MS = 120_000;
export const MAX_READER_PREFETCH_IN_FLIGHT = 3;
export const MAX_READER_BUNDLE_RESPONSE_BYTES = 2 * 1024 * 1024;

type CachedReaderBundle = {
  payload: ReaderBundlePayload;
  expiresAt: number;
  lastUsedAt: number;
  byteSize: number;
};

type ReaderBundleRequest = {
  controller: AbortController;
  promise: Promise<ReaderBundlePayload | null>;
  consumers: Set<symbol>;
  prefetchOnly: boolean;
  settled: boolean;
};

const bundleCache = new Map<string, CachedReaderBundle>();
let bundleExpiryTimer:ReturnType<typeof setTimeout>|undefined;
function scheduleBundleExpiry(){
  clearTimeout(bundleExpiryTimer);bundleExpiryTimer=undefined;
  if(!bundleCache.size)return;
  let next=Infinity;for(const entry of bundleCache.values())next=Math.min(next,entry.expiresAt);
  bundleExpiryTimer=setTimeout(()=>{bundleExpiryTimer=undefined;pruneExpiredBundles();scheduleBundleExpiry();},Math.max(1,next-Date.now()));
  (bundleExpiryTimer as unknown as {unref?:()=>void}).unref?.();
}
const scheduledPrefetches = new Map<string, number>();
const inFlightBundles = new Map<string, ReaderBundleRequest>();
const refreshingBundles = new Map<string, ReaderBundleRequest>();
// A later request owns cache publication; older consumers may finish without replacing its result.
const bundleCacheOwners = new Map<string, symbol>();

function utf8ByteLength(value: string) {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(value).byteLength;
  }
  return encodeURIComponent(value).replace(/%[0-9A-F]{2}|./g, 'x').length;
}

function readerPrefetchKey(article: ReaderPrefetchArticle) {
  return normalizeReaderSourceUrl(
    article.link || article.url || article.href,
    article.sourceUrl,
  );
}

function readerFallbackContent(article: ReaderPrefetchArticle) {
  return [
    article.contentSnippet,
    article.description,
    article.summary,
    article.excerpt,
    article.tacticalContext,
  ]
    .filter((item) => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim())
    .join('\n\n');
}

function buildReaderPayload(article: ReaderPrefetchArticle, url: string) {
  return buildReaderRequestPayload({
    url,
    fallbackTitle: article.title,
    fallbackContent: readerFallbackContent(article),
    ...(article.snippetOrigin === 'unified-memory' ? { fallbackOrigin: 'unified-memory' } : {}),
    source: article.source,
    sourceUrl: article.sourceUrl,
    sourceType: article.sourceType,
    category: article.category,
    leagueId: article.leagueId,
    apiUrl: article.apiUrl,
  });
}

function removeCachedBundle(key: string) {
  bundleCache.delete(key);
  scheduleBundleExpiry();
}

function pruneExpiredBundles(now = Date.now()) {
  for (const [key, entry] of bundleCache) {
    if (entry.expiresAt <= now) removeCachedBundle(key);
  }
}

function totalCachedBundleBytes() {
  let total = 0;
  for (const entry of bundleCache.values()) total += entry.byteSize;
  return total;
}

function cacheBundle(key: string, payload: ReaderBundlePayload) {
  const serialized = JSON.stringify(payload);
  const byteSize = utf8ByteLength(serialized);
  if (byteSize > MAX_READER_BUNDLE_CACHE_BYTES) {
    removeCachedBundle(key);
    return;
  }
  const entry: CachedReaderBundle = {
    payload,
    expiresAt: Date.now() + READER_BUNDLE_CACHE_TTL_MS,
    lastUsedAt: Date.now(),
    byteSize,
  };

  if (bundleCache.has(key)) removeCachedBundle(key);
  bundleCache.set(key, entry);
  pruneExpiredBundles();

  while (
    bundleCache.size > MAX_READER_BUNDLE_CACHE_ENTRIES
    || totalCachedBundleBytes() > MAX_READER_BUNDLE_CACHE_BYTES
  ) {
    const oldestKey = bundleCache.keys().next().value as string | undefined;
    if (!oldestKey) break;
    removeCachedBundle(oldestKey);
  }
  scheduleBundleExpiry();
}

function getCachedBundle(key: string) {
  const entry = bundleCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    removeCachedBundle(key);
    return null;
  }
  entry.lastUsedAt = Date.now();
  bundleCache.delete(key);
  bundleCache.set(key, entry);
  return entry.payload;
}

function clearScheduledPrefetch(key: string) {
  const timer = scheduledPrefetches.get(key);
  if (timer == null) return;
  if (typeof window !== 'undefined') window.clearTimeout(timer);
  scheduledPrefetches.delete(key);
}

function createAbortError(signal?: AbortSignal) {
  if (signal?.reason instanceof Error) return signal.reason;
  return new DOMException('Reader bundle request aborted', 'AbortError');
}

async function readResponseText(response: Response, signal: AbortSignal) {
  const contentLength = Number(response.headers?.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_READER_BUNDLE_RESPONSE_BYTES) {
    throw new Error('Reader bundle response exceeded the client safety limit');
  }

  if (!response.body?.getReader) {
    const text = await abortable(response.text(), signal);
    if (utf8ByteLength(text) > MAX_READER_BUNDLE_RESPONSE_BYTES) {
      throw new Error('Reader bundle response exceeded the client safety limit');
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  try {
    while (true) {
      const result = await abortable(reader.read(), signal);
      if (result.done) break;
      const chunk = result.value;
      byteLength += chunk.byteLength;
      if (byteLength > MAX_READER_BUNDLE_RESPONSE_BYTES) {
        void reader.cancel().catch(() => undefined);
        throw new Error('Reader bundle response exceeded the client safety limit');
      }
      chunks.push(chunk);
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    try { reader.releaseLock(); } catch { /* A broken transport can retain a pending native read. */ }
  }

  const bytes = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/** The page as a window of this app shows it, for a publisher that answers only a browser. */
export type ReaderShownPage = { html: string; url: string };

async function requestReaderBundle(article: ReaderPrefetchArticle, url: string, signal: AbortSignal, refresh = false, page?: ReaderShownPage): Promise<ReaderBundlePayload | null> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort(new DOMException('Reader bundle request timed out', 'TimeoutError'));
  }, READER_BUNDLE_TIMEOUT_MS);
  const abortRequest = () => controller.abort(signal.reason);
  if (signal.aborted) abortRequest();
  else signal.addEventListener('abort', abortRequest, { once: true });

  try {
    const response = await abortable(fetch('/api/news/reader-bundle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...buildReaderPayload(article, url), ...(refresh ? { refresh: true } : {}), ...(page ? { page } : {}) }),
      signal: controller.signal,
    }), controller.signal);
    if ([502, 503, 504].includes(response.status)) return { serviceUnavailable: true } as const;
    if (!response.ok) return null;
    const raw = await readResponseText(response, controller.signal);
    if (!raw.trim()) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as ReaderBundlePayload;
  } finally {
    clearTimeout(timeoutId);
    signal.removeEventListener('abort', abortRequest);
  }
}

function startBundleRequest(key: string, article: ReaderPrefetchArticle, prefetchOnly: boolean, refresh = false) {
  const controller = new AbortController();
  const flights = refresh ? refreshingBundles : inFlightBundles;
  const owner = Symbol('reader-cache-owner');
  bundleCacheOwners.set(key, owner);
  let request!: ReaderBundleRequest;
  const promise = requestReaderBundle(article, key, controller.signal, refresh)
    .then((payload) => {
      if (controller.signal.aborted) return null;
      if (payload && !payload.serviceUnavailable && bundleCacheOwners.get(key) === owner) cacheBundle(key, payload);
      return payload;
    })
    .catch(() => null)
    .finally(() => {
      request.settled = true;
      if (flights.get(key) === request) flights.delete(key);
      if (bundleCacheOwners.get(key) === owner) bundleCacheOwners.delete(key);
    });

  request = {
    controller,
    promise,
    consumers: new Set(),
    prefetchOnly,
    settled: false,
  };
  flights.set(key, request);
  return request;
}

function releaseConsumer(request: ReaderBundleRequest, token: symbol) {
  request.consumers.delete(token);
  if (!request.consumers.size && !request.prefetchOnly && !request.settled && !request.controller.signal.aborted) {
    request.controller.abort(createAbortError());
  }
}

function consumeBundle(request: ReaderBundleRequest, signal?: AbortSignal) {
  const token = Symbol('reader-bundle-consumer');
  request.consumers.add(token);
  request.prefetchOnly = false;

  if (signal?.aborted) {
    releaseConsumer(request, token);
    return Promise.reject(createAbortError(signal));
  }

  return new Promise<ReaderBundlePayload | null>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      releaseConsumer(request, token);
      reject(createAbortError(signal));
    };
    const finish = () => {
      signal?.removeEventListener('abort', onAbort);
      releaseConsumer(request, token);
    };

    signal?.addEventListener('abort', onAbort, { once: true });
    request.promise.then(
      (payload) => {
        if (settled) return;
        settled = true;
        finish();
        resolve(payload);
      },
      (error) => {
        if (settled) return;
        settled = true;
        finish();
        reject(error);
      },
    );
  });
}

export function peekReaderBundle(article: ReaderPrefetchArticle) {
  const key = readerPrefetchKey(article);
  return key ? getCachedBundle(key) : null;
}

export function getReaderBundle(article: ReaderPrefetchArticle, signal?: AbortSignal, options: { refresh?: boolean; reportUnavailable?: boolean } = {}) {
  if (signal?.aborted) return Promise.reject(createAbortError(signal));
  const key = readerPrefetchKey(article);
  if (!key || typeof fetch !== 'function') return Promise.resolve(null);
  clearScheduledPrefetch(key);

  const cached = getCachedBundle(key);
  if (cached && !options.refresh) {
    if (signal?.aborted) return Promise.reject(createAbortError(signal));
    return Promise.resolve(cached);
  }

  // A retry never joins an older ordinary read. Duplicate retries still share one request.
  const existing = options.refresh ? refreshingBundles.get(key) : refreshingBundles.get(key) || inFlightBundles.get(key);
  const request = existing && !existing.controller.signal.aborted
    ? existing
    : startBundleRequest(key, article, false, options.refresh === true);
  return consumeBundle(request, signal).then(payload => payload?.serviceUnavailable && !options.reportUnavailable ? null : payload);
}

/** Reads the article again from the page that a window of this app shows, and keeps the answer when it is the full text. */
export async function readerBundleFromPage(article: ReaderPrefetchArticle, page: ReaderShownPage, signal: AbortSignal) {
  const key = readerPrefetchKey(article);
  if (!key) return null;
  const owner = Symbol('reader-page-cache-owner');
  bundleCacheOwners.set(key, owner);
  try {
    const payload = await requestReaderBundle(article, key, signal, false, page).catch(() => null);
    if (payload?.serviceUnavailable) return null;
    const parsed = payload?.parsed as { diagnostics?: { accessRestricted?: boolean; publisherUnavailable?: boolean; publisherStatus?: number } } | undefined;
    const refused = parsed?.diagnostics?.accessRestricted || parsed?.diagnostics?.publisherUnavailable || [401, 402, 403, 404, 410, 429, 451].includes(Number(parsed?.diagnostics?.publisherStatus));
    if (payload && (!payload.blocked || refused) && bundleCacheOwners.get(key) === owner) cacheBundle(key, payload);
    return payload;
  } finally {
    if (bundleCacheOwners.get(key) === owner) bundleCacheOwners.delete(key);
  }
}

export function prefetchReaderBundle(article: ReaderPrefetchArticle) {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return;
  const key = readerPrefetchKey(article);
  if (!key || getCachedBundle(key) || inFlightBundles.has(key) || refreshingBundles.has(key) || scheduledPrefetches.has(key)) return;

  const timer = window.setTimeout(() => {
    scheduledPrefetches.delete(key);
    if (getCachedBundle(key) || inFlightBundles.has(key) || refreshingBundles.has(key)) return;
    const prefetchCount = [...inFlightBundles.values()].filter((request) => request.prefetchOnly).length;
    if (prefetchCount >= MAX_READER_PREFETCH_IN_FLIGHT) return;
    warmReaderModule();
    startBundleRequest(key, article, true);
  }, READER_PREFETCH_DWELL_MS);
  scheduledPrefetches.set(key, timer);
}

export function cancelReaderPrefetch(article: ReaderPrefetchArticle) {
  const key = readerPrefetchKey(article);
  if (!key) return;
  clearScheduledPrefetch(key);
  const request = inFlightBundles.get(key);
  if (request?.prefetchOnly && !request.consumers.size) request.controller.abort(createAbortError());
}

export function getReaderPrefetchStatsForTests() {
  return {
    cacheEntries: bundleCache.size,
    cacheBytes: totalCachedBundleBytes(),
    scheduledPrefetches: scheduledPrefetches.size,
    inFlightBundles: inFlightBundles.size + refreshingBundles.size,
    prefetchInFlight: [...inFlightBundles.values()].filter((request) => request.prefetchOnly).length,
  };
}

export function expireReaderBundleCacheForTests(article: ReaderPrefetchArticle) {
  const entry = bundleCache.get(readerPrefetchKey(article));
  if (entry) entry.expiresAt = Date.now() - 1;
}

export function clearReaderPrefetchStateForTests() {
  for (const timer of scheduledPrefetches.values()) {
    if (typeof window !== 'undefined') window.clearTimeout(timer);
  }
  for (const request of inFlightBundles.values()) request.controller.abort(createAbortError());
  for (const request of refreshingBundles.values()) request.controller.abort(createAbortError());
  scheduledPrefetches.clear();
  inFlightBundles.clear();
  refreshingBundles.clear();
  bundleCacheOwners.clear();
  bundleCache.clear();
  clearTimeout(bundleExpiryTimer);bundleExpiryTimer=undefined;
}
