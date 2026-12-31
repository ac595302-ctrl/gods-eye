import { createHash } from 'node:crypto';
import express, { type Express, type RequestHandler } from 'express';
import { BoundedJsonTtlCache } from '../../../platform/cache/server/boundedJsonTtlCache';
import { createHttpRequestLifetime } from '../../../server/httpRequestLifetime';
import { publisherArea } from './sourceArea';
import { isCurrentArticlePlace, type ArticlePlaceResult } from '../runtime/geographic-data/articlePlace';
import { ARTICLE_PLACE_FIELD_LIMITS, ARTICLE_PLACE_REQUEST_LIMIT, articlePlaceItemFingerprint, type ArticlePlaceRequestItem } from '../runtime/geographic-data/articlePlaceRequest';

type PlaceStore = { readCanonicalNewsRevisionPlaces(revisionIds: readonly string[]): Map<string, unknown> };
/** The same read away from the server's thread (worldMemoryReadService.ts): up to 250 rows spread over the store. */
type PlaceReads = { articlePlaces(revisionIds: string[], signal?: AbortSignal): Promise<Map<string, unknown>> };
type Resolver = { resolveArticlePlace(input: { title: string; summary?: string; content?: string; source?: string; category?: string; tags?: string[] }): ArticlePlaceResult };
type Gazetteer = { warmNewsCityGazetteer(): Promise<unknown>; newsCityGazetteerReady(): boolean; releaseNewsCityGazetteer(): void };

/** Answers stay for the same text; a bounded projection over the resolver, rebuilt on demand, never a research store. */
const CACHE = { maxEntries: 4_000, maxBytes: 3 * 1024 * 1024 }, CACHE_MS = 6 * 60 * 60_000;
/** The city catalogue costs about 35 MB of heap. It stays while World Map asks, and is given back after this quiet time. */
const RELEASE_AFTER_MS = 3 * 60_000;

function validItem(item: any): item is ArticlePlaceRequestItem {
  const limits = ARTICLE_PLACE_FIELD_LIMITS;
  const optional = (value: unknown, max: number) => value === undefined || typeof value === 'string' && value.length <= max;
  return Boolean(item) && typeof item.key === 'string' && item.key.length > 0 && item.key.length <= limits.key
    && typeof item.title === 'string' && item.title.length <= limits.title
    && (item.revisionId === undefined || typeof item.revisionId === 'string' && /^[A-Za-z0-9_:.-]{4,160}$/.test(item.revisionId))
    && optional(item.summary, limits.summary) && optional(item.content, limits.content) && optional(item.source, limits.source) && optional(item.category, limits.category)
    && (item.tags === undefined || Array.isArray(item.tags) && item.tags.length <= limits.tags && item.tags.every((tag: unknown) => typeof tag === 'string' && tag.length <= limits.tag));
}

/** World Map's stories wait for these answers: without a line in the log nobody can tell why its list is empty. */
const tellPlacesFailed = (part: 'kept' | 'catalogue', articles: number) => console.error('[GodsEyeDiagnostic]' + JSON.stringify({ kind: 'article-places-failed', part, articles }));

export function createArticlePlaceService(deps: { store: () => PlaceStore; reads?: () => PlaceReads; load?: () => Promise<[Resolver, Gazetteer]>; releaseAfterMs?: number }) {
  // The key is a digest: the texts themselves (up to 4,000 titles and summaries) stayed as keys.
  const cache = new BoundedJsonTtlCache<ArticlePlaceResult>(CACHE);
  let releaseTimer: ReturnType<typeof setTimeout> | undefined;
  let held: Gazetteer | undefined;
  const load = deps.load || (async () => Promise.all([
    import('../runtime/geographic-data/articlePlaceResolver'),
    import('../runtime/geographic-data/newsGeoExtraction'),
  ]) as Promise<[Resolver, Gazetteer]>);
  const holdCatalogue = (gazetteer: Gazetteer) => {
    held = gazetteer;
    if (releaseTimer) clearTimeout(releaseTimer);
    releaseTimer = setTimeout(() => { releaseTimer = undefined; held?.releaseNewsCityGazetteer(); held = undefined; }, deps.releaseAfterMs ?? RELEASE_AFTER_MS);
    releaseTimer.unref?.();
  };

  /** Stored places first; the rest resolved from the text sent. Unresolved answers are kept: the map shows no point. */
  async function places(items: ArticlePlaceRequestItem[], signal?: AbortSignal): Promise<Record<string, ArticlePlaceResult>> {
    signal?.throwIfAborted();
    const answers: Record<string, ArticlePlaceResult> = {};
    const pending: Array<{ item: ArticlePlaceRequestItem; fingerprint: string }> = [];
    const revisionIds = items.filter(item => item.revisionId && !item.content).map(item => item.revisionId!);
    // Memory that does not answer never empties the map: the place comes from the text that was sent.
    let stored = new Map<string, unknown>();
    if (revisionIds.length) {
      const ids = [...new Set(revisionIds)];
      try {
        stored = deps.reads ? await deps.reads().articlePlaces(ids, signal) : deps.store().readCanonicalNewsRevisionPlaces(ids);
      } catch {
        // Closing the map or changing watches retires the lookup and its fallback.
        signal?.throwIfAborted();
        tellPlacesFailed('kept', revisionIds.length);
      }
      signal?.throwIfAborted();
    }
    for (const item of items) {
      const retained = item.revisionId && !item.content ? stored.get(item.revisionId) : undefined;
      if (isCurrentArticlePlace(retained)) { answers[item.key] = retained; continue; }
      const fingerprint = createHash('sha256').update(articlePlaceItemFingerprint(item)).digest('base64url');
      const cached = cache.get(fingerprint);
      if (cached) { answers[item.key] = cached; continue; }
      if (item.title.trim() || item.summary?.trim()) pending.push({ item, fingerprint });
    }
    if (!pending.length) return answers;
    const [resolver, gazetteer] = await load();
    signal?.throwIfAborted();
    // Another owner (the article place sweep) may give the catalogue back between our await and this read.
    for (let attempt = 0; attempt < 2 && !gazetteer.newsCityGazetteerReady(); attempt += 1) {
      await gazetteer.warmNewsCityGazetteer();
      // An interrupted caller can still have loaded the shared catalogue. Keep its idle release.
      if (signal?.aborted && gazetteer.newsCityGazetteerReady()) holdCatalogue(gazetteer);
      signal?.throwIfAborted();
    }
    // A region-only answer must never stand in for an unloaded catalogue.
    if (!gazetteer.newsCityGazetteerReady()) throw new Error('The city catalogue did not load.');
    holdCatalogue(gazetteer);
    for (const [index, { item, fingerprint }] of pending.entries()) {
      // About 7 ms an article: a page of 250 new ones blocked the server for almost two seconds. Requests go first.
      if (index && index % 8 === 0) { await new Promise<void>(resolve => setImmediate(resolve)); signal?.throwIfAborted(); }
      // A background sweep releases its catalogue after the page completes.
      // It can finish while this request yields to the next group of readers.
      if (!gazetteer.newsCityGazetteerReady()) {
        await gazetteer.warmNewsCityGazetteer();
        signal?.throwIfAborted();
        if (!gazetteer.newsCityGazetteerReady()) throw new Error('The city catalogue did not reload.');
      }
      // Another page may have resolved this exact text while we warmed the
      // catalogue or yielded between batches. Reuse that fallback answer.
      const cached = cache.get(fingerprint);
      if (cached) { answers[item.key] = cached; continue; }
      const place = resolver.resolveArticlePlace({ title: item.title, summary: item.summary, content: item.content, source: item.source, category: item.category, tags: item.tags });
      cache.set(fingerprint, place, CACHE_MS);
      answers[item.key] = place;
    }
    return answers;
  }
  return { places, /** Nobody uses the app. The catalogue goes by its own time, never under a running read. */ release() { cache.clear(); }, stop() { if (releaseTimer) clearTimeout(releaseTimer); releaseTimer = undefined; } };
}

export type ArticlePlaceService = ReturnType<typeof createArticlePlaceService>;
/** World Map's article places (news program pass 2): read only, no model, no network. The same service places media
 * (videos, social posts) as Global Feed keeps them in Unified Memory, so one answer cache and one catalogue serve both. */
export function registerArticlePlaceRoute(app: Express, deps: { read: RequestHandler; store: () => PlaceStore; service?: ArticlePlaceService }) {
  const service = deps.service || createArticlePlaceService({ store: deps.store });
  app.post('/api/world-map/article-places', deps.read, express.json({ limit: '3mb' }), async (req, res) => {
    // Stored places are read without a per-key policy, as in the other place reads: the local operator only.
    if (/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) return void res.status(403).json({ error: 'Article place reads require the local operator.' });
    const items = req.body?.items;
    if (!Array.isArray(items) || items.length > ARTICLE_PLACE_REQUEST_LIMIT || !items.every(validItem))
      return void res.status(400).json({ error: `items is a list of at most ${ARTICLE_PLACE_REQUEST_LIMIT} articles, each with a key and a title within the field limits.` });
    res.setHeader('Cache-Control', 'no-store');
    // The map closed: the rest of the list is not worked out for nobody.
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const places = await service.places(items, lifetime.signal);
      if (lifetime.signal.aborted) return;
      // Projection only. A publisher's home country must never enter the resolver cache, the
      // saved revision's place, a situation match, or its citations as evidence of an event.
      const sourceAreas = Object.create(null);
      for (const item of items) {
        if (!item.source || places[item.key]?.status !== 'unresolved' || !/^(revision|url|id|title):/.test(item.key)) continue;
        const area = publisherArea(item.source);
        if (area) sourceAreas[item.key] = area;
      }
      res.json({ places, sourceAreas });
    }
    catch (error) {
      if (lifetime.signal.aborted) return;
      tellPlacesFailed('catalogue', items.length);
      res.status(503).json({ error: error instanceof Error ? error.message : 'Article places could not be read.' });
    }
  });
  return service;
}
