import { retainMarketRead } from "../../lib/retainMarketReads";
const BASE_URL = "/api/alt";
const ALT_DATA_CACHE_TTL_MS = 120_000;

type CacheEntry<T> = { timestamp: number; promise?: Promise<T>; data?: T };
const altDataCache = new Map<string, CacheEntry<unknown>>();

async function fetchAltJson<T>(
  cacheKey: string,
  url: string,
  callerSignal?: AbortSignal,
): Promise<T> {
  const signal = AbortSignal.any([
    ...(callerSignal ? [callerSignal] : []),
    AbortSignal.timeout(12000),
  ]);
  signal.throwIfAborted();
  const now = Date.now();
  const cached = altDataCache.get(cacheKey);
  if (cached) {
    if (cached.promise && !callerSignal) return cached.promise as Promise<T>;
    if (
      !cached.promise &&
      cached.data !== undefined &&
      now - cached.timestamp < ALT_DATA_CACHE_TTL_MS
    ) {
      return cached.data as T;
    }
  }

  const promise = fetch(url, { signal })
    .then(async (res) => {
      if (!res.ok) throw new Error(`Alt data request failed (${res.status})`);
      return res.json() as Promise<T>;
    })
    .then((data) => {
      signal.throwIfAborted();
      if (altDataCache.size >= 64)
        altDataCache.delete(altDataCache.keys().next().value!);
      retainMarketRead(url.replace(/^\/api/, ""), data);
      altDataCache.set(cacheKey, { timestamp: Date.now(), data });
      return data;
    })
    .catch((error) => {
      if (!callerSignal) altDataCache.delete(cacheKey);
      throw error;
    });

  if (!callerSignal) altDataCache.set(cacheKey, { timestamp: now, promise });
  return promise;
}

export async function fetchRedditSentiment(
  symbol: string,
  signal?: AbortSignal,
) {
  return fetchAltJson<any[]>(
    `${BASE_URL}/reddit:${symbol}`,
    `${BASE_URL}/reddit?symbol=${encodeURIComponent(symbol)}`,
    signal,
  );
}

export async function fetchWikipediaPageviews(
  article: string,
  signal?: AbortSignal,
) {
  return fetchAltJson<Array<{ views: number }>>(
    `${BASE_URL}/wikipedia:${article}`,
    `${BASE_URL}/wikipedia?article=${encodeURIComponent(article)}`,
    signal,
  );
}

export async function fetchOpenSecretsSignals(
  symbol: string,
  companyName?: string,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({
    symbol,
    companyName: companyName || symbol,
    limit: "6",
  });
  const cacheKey = `/api/opensecrets/entity:${symbol}:${companyName || symbol}`;
  return fetchAltJson(
    cacheKey,
    `/api/opensecrets/entity?${params.toString()}`,
    signal,
  );
}

export async function fetchOpenSecretsFeed(limit = 5, signal?: AbortSignal) {
  return fetchAltJson(
    `/api/opensecrets/feed:${limit}`,
    `/api/opensecrets/feed?limit=${limit}`,
    signal,
  );
}
