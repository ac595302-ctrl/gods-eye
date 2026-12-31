export type OpenSecretsCacheState = 'fresh' | 'cached' | 'stale';

type CacheRecord<T> = {
  value: T;
  createdAt: number;
  freshUntil: number;
  staleUntil: number;
  bytes: number;
};

type InFlight<T> = {
  controller: AbortController;
  subscribers: number;
  promise: Promise<CacheRecord<T>>;
};

export type OpenSecretsCacheResult<T> = {
  value: T;
  cache: OpenSecretsCacheState;
  cachedAt: number;
};

export class BoundedOpenSecretsCache {
  private readonly entries = new Map<string, CacheRecord<unknown>>();
  private readonly inFlight = new Map<string, InFlight<unknown>>();
  private totalBytes = 0;

  constructor(
    private readonly options = {
      freshTtlMs: 20 * 60_000,
      staleTtlMs: 2 * 60 * 60_000,
      maxEntries: 48,
      maxBytes: 2_000_000,
    },
    private readonly now = () => Date.now(),
  ) {}

  private encodedBytes(value: unknown) {
    return new TextEncoder().encode(JSON.stringify(value)).byteLength;
  }

  private sweep() {
    const now = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.staleUntil <= now) {
        this.entries.delete(key);
        this.totalBytes -= entry.bytes;
      }
    }
    while (this.entries.size > this.options.maxEntries || this.totalBytes > this.options.maxBytes) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (!oldest) break;
      const entry = this.entries.get(oldest);
      this.entries.delete(oldest);
      if (entry) this.totalBytes -= entry.bytes;
    }
  }

  private remember<T>(key: string, value: T) {
    const bytes = this.encodedBytes(value);
    if (bytes > this.options.maxBytes) return null;
    const previous = this.entries.get(key);
    if (previous) this.totalBytes -= previous.bytes;
    const createdAt = this.now();
    const entry: CacheRecord<T> = {
      value,
      createdAt,
      freshUntil: createdAt + this.options.freshTtlMs,
      staleUntil: createdAt + this.options.staleTtlMs,
      bytes,
    };
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.totalBytes += bytes;
    this.sweep();
    return entry;
  }

  private start<T>(key: string, loader: (signal: AbortSignal) => Promise<T>) {
    const existing = this.inFlight.get(key) as InFlight<T> | undefined;
    if (existing && !existing.controller.signal.aborted) return existing;
    const controller = new AbortController();
    const inFlight: InFlight<T> = {
      controller,
      subscribers: 0,
      promise: Promise.resolve()
        .then(() => {
          controller.signal.throwIfAborted();
          return loader(controller.signal);
        })
        .then((value) => {
          if (controller.signal.aborted) throw controller.signal.reason;
          return this.remember(key, value) || {
            value,
            createdAt: this.now(),
            freshUntil: this.now(),
            staleUntil: this.now(),
            bytes: 0,
          };
        })
        .finally(() => {
          if (this.inFlight.get(key) === inFlight) this.inFlight.delete(key);
        }),
    };
    this.inFlight.set(key, inFlight as InFlight<unknown>);
    return inFlight;
  }

  private waitFor<T>(key: string, inFlight: InFlight<T>, signal?: AbortSignal) {
    inFlight.subscribers += 1;
    return new Promise<CacheRecord<T>>((resolve, reject) => {
      let settled = false;
      const unsubscribe = () => {
        if (settled) return;
        settled = true;
        inFlight.subscribers -= 1;
        if (inFlight.subscribers === 0 && this.inFlight.get(key) === inFlight && !inFlight.controller.signal.aborted) {
          inFlight.controller.abort(new DOMException('All OpenSecrets subscribers disconnected.', 'AbortError'));
        }
      };
      const onAbort = () => {
        unsubscribe();
        reject(signal?.reason || new DOMException('OpenSecrets request aborted.', 'AbortError'));
      };
      if (signal?.aborted) return onAbort();
      signal?.addEventListener('abort', onAbort, { once: true });
      inFlight.promise.then((entry) => {
        signal?.removeEventListener('abort', onAbort);
        unsubscribe();
        resolve(entry);
      }, (error) => {
        signal?.removeEventListener('abort', onAbort);
        unsubscribe();
        reject(error);
      });
    });
  }

  async get<T>(key: string, loader: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<OpenSecretsCacheResult<T>> {
    if (signal?.aborted) throw signal.reason || new DOMException('OpenSecrets request aborted.', 'AbortError');
    this.sweep();
    const entry = this.entries.get(key) as CacheRecord<T> | undefined;
    const now = this.now();
    if (entry && entry.freshUntil > now) {
      this.entries.delete(key);
      this.entries.set(key, entry);
      return { value: entry.value, cache: 'cached', cachedAt: entry.createdAt };
    }
    if (entry && entry.staleUntil > now) {
      void this.start(key, loader).promise.catch(() => undefined);
      return { value: entry.value, cache: 'stale', cachedAt: entry.createdAt };
    }
    const loaded = await this.waitFor(key, this.start(key, loader), signal);
    return { value: loaded.value, cache: 'fresh', cachedAt: loaded.createdAt };
  }

  stats() {
    this.sweep();
    return { entries: this.entries.size, bytes: this.totalBytes, inFlight: this.inFlight.size };
  }
}

export type OpenSecretsDependencies = {
  getApiKey: () => string;
  fetchExternal: (url: string, init: RequestInit, options: { timeoutMs: number; maxRedirects: number; signal?: AbortSignal }) => Promise<{ response: Response; finalUrl: string }>;
  readJson: (response: Response, maxBytes: number, signal?: AbortSignal) => Promise<unknown>;
  buildNewsPacket: (query: string, limit: number, signal?: AbortSignal) => Promise<Record<string, unknown>>;
};

const API_BASE_URL = 'https://www.opensecrets.org/api/';
const DOCS_URL = 'https://www.opensecrets.org/api/';
const OPEN_DATA_URL = 'https://www.opensecrets.org/open-data';

export function cleanOpenSecretsQuery(...parts: unknown[]) {
  return parts.map((part) => String(part || '').replace(/\$+/g, ' ').trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, 240);
}

export function openSecretsSearchLinks(query: string) {
  const q = encodeURIComponent(query);
  return [
    { label: 'OpenSecrets Search', url: `https://www.opensecrets.org/search?q=${q}` },
    { label: 'Lobbying', url: 'https://www.opensecrets.org/federal-lobbying' },
    { label: 'Organizations', url: 'https://www.opensecrets.org/orgs' },
    { label: 'Industries', url: 'https://www.opensecrets.org/industries' },
  ];
}

function normalizeApiPayload(payload: any) {
  const node = payload?.response?.organization || payload?.organization || payload?.response || payload;
  return node?.['@attributes'] || node?.attributes || node || null;
}

export function createOpenSecretsService(deps: OpenSecretsDependencies, cache = new BoundedOpenSecretsCache()) {
  const status = () => {
    const configured = Boolean(deps.getApiKey());
    return {
      configured,
      officialApiReady: false,
      state: configured ? 'configured-unverified' : 'config-missing',
      source: 'OpenSecrets',
      apiBaseUrl: API_BASE_URL,
      docsUrl: DOCS_URL,
      openDataUrl: OPEN_DATA_URL,
      note: configured
        ? 'OPENSECRETS_API_KEY is configured. Org summary calls require a CRP organization id.'
        : 'Add OPENSECRETS_API_KEY for official API calls. Name/ticker lookups use OpenSecrets-scoped news/search packets until a CRP org id is supplied.',
    };
  };

  const orgSummary = async (crpId: string, signal?: AbortSignal) => {
    const apiKey = deps.getApiKey();
    if (!apiKey) throw new Error('OPENSECRETS_API_KEY is not configured');
    const normalizedId = String(crpId || '').trim();
    if (!/^[A-Za-z0-9_-]{2,40}$/.test(normalizedId)) throw new Error('A valid OpenSecrets CRP organization id is required');
    return cache.get(`opensecrets:orgSummary:${normalizedId}`, async (requestSignal) => {
      const url = new URL(API_BASE_URL);
      url.searchParams.set('method', 'orgSummary');
      url.searchParams.set('id', normalizedId);
      url.searchParams.set('apikey', apiKey);
      url.searchParams.set('output', 'json');
      const { response, finalUrl } = await deps.fetchExternal(url.toString(), { headers: { Accept: 'application/json', 'User-Agent': 'GodsEyeOpenSecrets/3.0 (+local finance intelligence)' } }, { timeoutMs: 9000, maxRedirects: 1, signal: requestSignal });
      if (requestSignal.aborted || !response.ok) {
        void response.body?.cancel().catch(() => undefined);
        requestSignal.throwIfAborted();
        throw new Error(`OpenSecrets API returned HTTP ${response.status}`);
      }
      const raw = await deps.readJson(response, 900_000, requestSignal);
      requestSignal.throwIfAborted();
      return { crpId: normalizedId, finalUrl: finalUrl.replace(apiKey, 'REDACTED'), raw, normalized: normalizeApiPayload(raw), capturedAt: new Date().toISOString() };
    }, signal);
  };

  const publisherOnly = (packet: Record<string, unknown>):Record<string,any> => ({...packet, basis:'publisher_reporting', articles:(Array.isArray(packet.articles)?packet.articles:[]).filter((article:any)=>{try{const host=new URL(article.url||article.link||'').hostname;return host==='opensecrets.org'||host.endsWith('.opensecrets.org');}catch{return false;}})});
  const feed = (query: string, limit: number, signal?: AbortSignal) => cache.get(
    `opensecrets:feed:${query}:${limit}`,
    async (requestSignal) => publisherOnly(await deps.buildNewsPacket(query, limit, requestSignal)),
    signal,
  );

  const entity = async (input: { symbol: string; companyName: string; query: string; crpId: string; limit: number }, signal?: AbortSignal) => {
    const { symbol, companyName, query, crpId, limit } = input;
    const key = `opensecrets:entity:${query}:${symbol}:${companyName}:${crpId}:${limit}`;
    return cache.get(key, async (requestSignal) => {
      // These sources are independent. Do not make public news wait for the
      // official API (or its timeout); preserve each source's useful fallback.
      const [official, newsPacket] = await Promise.all([
        (async () => {
          if (!crpId) return { apiSummary: null, apiError: null };
          try {
            return { apiSummary: (await orgSummary(crpId, requestSignal)).value, apiError: null };
          } catch (error) {
            requestSignal.throwIfAborted();
            return { apiSummary: null, apiError: error instanceof Error ? error.message : 'OpenSecrets API org summary failed' };
          }
        })(),
        (async () => {
          requestSignal.throwIfAborted();
          try {
            return publisherOnly(await deps.buildNewsPacket(query || companyName || symbol || crpId, limit, requestSignal));
          } catch (error) {
            requestSignal.throwIfAborted();
            return { query, generatedAt: new Date().toISOString(), diagnostics: { returnedCount: 0, errors: [error instanceof Error ? error.message : 'news lookup failed'] }, articles: [] };
          }
        })(),
      ]);
      requestSignal.throwIfAborted();
      return {
        ok: true, source: 'OpenSecrets', symbol, companyName, query: query || companyName || symbol || crpId, crpId: crpId || null, status: status(), ...official,
        searchLinks: openSecretsSearchLinks(query || companyName || symbol || crpId),
        intelligenceQueries: ['lobbying', 'PAC contributions', 'campaign finance', 'outside spending'].map((suffix) => `site:opensecrets.org "${query || companyName || symbol}" ${suffix}`),
        relationshipHints: ['Map lobbying/industry spend to regulation-sensitive catalysts.', 'Compare PAC/contribution clusters against political decision timelines.', 'Cross-check OpenSecrets signals with SEC filings, government contracts, news, and $ALCO flow spikes before forming a thesis.'],
        newsPacket, capturedAt: new Date().toISOString(),
      };
    }, signal);
  };

  return { status, feed, entity, cache };
}
