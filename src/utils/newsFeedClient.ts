import type { Article } from '../store/useNewsStore';

type NewsFeedResponse = {
  articles?: Article[];
  analysis?: unknown;
  diagnostics?: unknown;
  generatedAt?: string;
  pagination?: unknown;
};

export const RESPONSE_CACHE_TTL_MS = 5 * 60 * 1_000;
export const MAX_RESPONSE_CACHE_ENTRIES = 24;
export const MAX_RESPONSE_CACHE_BYTES = 1_500_000;

type CachedResponse = {
  etag: string;
  body: NewsFeedResponse;
  storedAt: number;
  byteSize: number;
};

type InFlightRequest = {
  startedAt: number;
  controller: AbortController;
  promise: Promise<NewsFeedResponse>;
  consumers: Set<symbol>;
  settled: boolean;
};

const inFlight = new Map<string, InFlightRequest>();
// Keep validators and bodies together. A validator without its body can turn a
// valid 304 into an empty feed, and independent maps made both unbounded.
const responseCache = new Map<string, CachedResponse>();

function requireAvailableFeed(body: NewsFeedResponse) {
  const diagnostics = body.diagnostics as { errors?: unknown } | undefined;
  if (Array.isArray(body.articles) && body.articles.length === 0
    && Array.isArray(diagnostics?.errors) && diagnostics.errors.length > 0) {
    throw new Error('News sources are temporarily unavailable. Existing stories have been kept.');
  }
  return body;
}

function byteLength(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value) || '').byteLength;
}

function getCachedResponse(url: string) {
  const cached = responseCache.get(url);
  if (!cached) return undefined;
  if (Date.now() - cached.storedAt >= RESPONSE_CACHE_TTL_MS) {
    responseCache.delete(url);
    return undefined;
  }
  // Map insertion order is the LRU order.
  responseCache.delete(url);
  responseCache.set(url, cached);
  return cached;
}

function cacheResponse(url: string, etag: string | null, body: NewsFeedResponse) {
  // A new representation invalidates the previous validator even when the
  // server stops issuing ETags or the new body is too large to retain.
  responseCache.delete(url);
  const now = Date.now();
  for (const [key, cached] of responseCache) {
    if (now - cached.storedAt >= RESPONSE_CACHE_TTL_MS) responseCache.delete(key);
  }
  if (!etag) return;
  const entry: CachedResponse = { etag, body, storedAt: Date.now(), byteSize: byteLength(body) };
  if (entry.byteSize > MAX_RESPONSE_CACHE_BYTES) return;
  responseCache.delete(url);
  responseCache.set(url, entry);
  let totalBytes = 0;
  for (const value of responseCache.values()) totalBytes += value.byteSize;
  while (responseCache.size > MAX_RESPONSE_CACHE_ENTRIES || totalBytes > MAX_RESPONSE_CACHE_BYTES) {
    const oldestUrl = responseCache.keys().next().value as string | undefined;
    if (!oldestUrl) break;
    totalBytes -= responseCache.get(oldestUrl)?.byteSize || 0;
    responseCache.delete(oldestUrl);
  }
}

function withoutSignal(init: RequestInit) {
  const { signal: _signal, ...requestInit } = init;
  return requestInit;
}

function abortError() {
  return new DOMException('The news feed request was aborted.', 'AbortError');
}

function releaseConsumer(request: InFlightRequest, token: symbol) {
  request.consumers.delete(token);
  if (!request.settled && request.consumers.size === 0 && !request.controller.signal.aborted) {
    request.controller.abort(abortError());
  }
}

function forConsumer(request: InFlightRequest, signal?: AbortSignal | null) {
  const token = Symbol('news-feed-consumer');
  request.consumers.add(token);
  if (signal?.aborted) {
    releaseConsumer(request, token);
    return Promise.reject(abortError());
  }
  return new Promise<NewsFeedResponse>((resolve, reject) => {
    let settled = false;
    const finish = () => {
      signal?.removeEventListener('abort', onAbort);
      request.controller.signal.removeEventListener('abort', onSharedAbort);
      releaseConsumer(request, token);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      finish();
      reject(abortError());
    };
    const onSharedAbort = () => {
      if (settled) return;
      settled = true;
      finish();
      reject(request.controller.signal.reason || abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    request.controller.signal.addEventListener('abort', onSharedAbort, { once: true });
    if(request.controller.signal.aborted)onSharedAbort();
    request.promise.then(
      (body) => {
        if (settled) return;
        settled = true;
        finish();
        resolve(body);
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

export async function fetchNewsFeed(url: string, init: RequestInit = {}) {
  if (init.signal?.aborted) throw abortError();
  const existing = inFlight.get(url);
  // Timers may not run while the desktop sleeps. Never join an overdue socket
  // merely because its queued timeout has not fired yet on wake.
  if(existing&&!existing.settled&&Date.now()-existing.startedAt>=25000)existing.controller.abort(new DOMException('Expired feed request retired on resume.','TimeoutError'));
  if (existing && !existing.controller.signal.aborted) return forConsumer(existing, init.signal);

  const headers = new Headers(init.headers);
  const forceRefresh = new URL(url, 'http://localhost').searchParams.get('refresh') === '1';
  const cached = forceRefresh ? undefined : getCachedResponse(url);
  if (cached) headers.set('If-None-Match', cached.etag);
  if (forceRefresh) headers.delete('If-None-Match');

  // The internal controller belongs to the shared operation. Individual caller
  // signals release only their own consumer; the operation is aborted once its
  // final consumer leaves.
  const controller = new AbortController();
  // A backgrounded socket must not pin the shared request forever on resume.
  const deadline = setTimeout(() => controller.abort(new DOMException('News feed timed out. Retry when online.', 'TimeoutError')), 25_000);
  let request!: InFlightRequest;
  const promise = fetch(url, { ...withoutSignal(init), headers, signal: controller.signal })
    .then(async (response) => {
      if (response.status === 304) {
        if (controller.signal.aborted) throw abortError();
        const revalidated = getCachedResponse(url);
        if (revalidated) {
          revalidated.storedAt = Date.now();
          return revalidated.body;
        }
        // ETag known but body evicted: refetch without the conditional header
        // instead of surfacing a bogus empty feed.
        const freshHeaders = new Headers(init.headers);
        freshHeaders.delete('If-None-Match');
        const fresh = await fetch(url, { ...withoutSignal(init), headers: freshHeaders, signal: controller.signal });
        if (!fresh.ok) throw new Error(`News feed request failed: HTTP ${fresh.status}`);
        const freshEtag = fresh.headers.get('etag');
        const freshBody = requireAvailableFeed(await fresh.json() as NewsFeedResponse);
        if (controller.signal.aborted) throw abortError();
        cacheResponse(url, freshEtag, freshBody);
        return freshBody;
      }
      if (!response.ok) {
        throw new Error(`News feed request failed: HTTP ${response.status}`);
      }
      const etag = response.headers.get('etag');
      const body = requireAvailableFeed(await response.json() as NewsFeedResponse);
      if (controller.signal.aborted) throw abortError();
      cacheResponse(url, etag, body);
      return body;
    })
    .finally(() => {
      clearTimeout(deadline);
      request.settled = true;
      if (inFlight.get(url) === request) inFlight.delete(url);
    });

  request = { startedAt:Date.now(),controller, promise, consumers: new Set(), settled: false };
  inFlight.set(url, request);
  controller.signal.addEventListener('abort', () => {
    // A stalled transport/body reader may never settle even after abort. Do
    // not let it pin the URL and make every later retry join a dead operation.
    if(inFlight.get(url) === request)inFlight.delete(url);
  }, {once:true});
  return forConsumer(request, init.signal);
}

export function clearNewsFeedClientForTests() {
  for (const request of inFlight.values()) request.controller.abort(abortError());
  inFlight.clear();
  responseCache.clear();
}

export function getNewsFeedClientStatsForTests() {
  let cacheBytes = 0;
  for (const entry of responseCache.values()) cacheBytes += entry.byteSize;
  return { inFlight: inFlight.size, cacheEntries: responseCache.size, cacheBytes };
}

export function expireNewsFeedClientCacheForTests(url: string) {
  const entry = responseCache.get(url);
  if (entry) entry.storedAt = Date.now() - RESPONSE_CACHE_TTL_MS;
}
