import { useEffect, useMemo, useState } from 'react';
import { useScreenShown } from '../../../platform/sessions/screenShown';
import type { ArticlePlaceResult } from '../runtime/geographic-data/articlePlace';
import { ARTICLE_PLACE_REQUEST_LIMIT, articlePlaceItemFingerprint, boundArticlePlaceItem, type ArticlePlaceRequestItem } from '../runtime/geographic-data/articlePlaceRequest';

import type { MediaSourceArea } from '../../../shared/mediaSourceArea';

type MapAnswer = ArticlePlaceResult & { sourceArea?: MediaSourceArea };

/** Answers already received in this window, by the text that was sent (bounded). */
const answered = new Map<string, MapAnswer>();
const ANSWERS_KEPT = 6_000, ANSWER_CHARACTERS = 3_000_000;
let answerCharacters = 0;

type Asked = { item: ArticlePlaceRequestItem; fingerprint: string };

/** One request. Its answers are kept for this window; an article the server says nothing about has no entry. */
async function readPlaces(batch: readonly Asked[], signal: AbortSignal): Promise<Map<string, MapAnswer>> {
  const response = await fetch('/api/world-map/article-places', {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({ items: batch.map(entry => entry.item) }),
  });
  if (!response.ok) throw new Error(`Article places could not be read (${response.status}).`);
  const data = await response.json() as { places?: Record<string, ArticlePlaceResult>; sourceAreas?: Record<string, MediaSourceArea> }, places = new Map<string, MapAnswer>();
  signal.throwIfAborted();
  for (const { item, fingerprint } of batch) {
    const place = data.places?.[item.key];
    if (!place) continue;
    const area = data.sourceAreas?.[item.key];
    const answer = area && place.status === 'unresolved' ? { ...place, sourceArea: area } : place;
    places.set(item.key, answer);
    if (!answered.delete(fingerprint)) answerCharacters += fingerprint.length;
    answered.set(fingerprint, answer);
  }
  while (answered.size > ANSWERS_KEPT || answerCharacters > ANSWER_CHARACTERS) {
    const first = answered.keys().next().value!;
    answerCharacters -= first.length;
    answered.delete(first);
  }
  return places;
}

/** Asks the server for the places of the articles on the map (news program pass 2). The page loads no city catalogue
 * and runs no geolocation of its own. Only articles not answered before are sent, 250 at a time. */
export async function fetchArticlePlaces(items: ArticlePlaceRequestItem[], signal: AbortSignal): Promise<Map<string, MapAnswer>> {
  const places = new Map<string, MapAnswer>();
  const missing = new Map<string, Asked>();
  for (const raw of items) {
    const item = boundArticlePlaceItem(raw);
    const fingerprint = articlePlaceItemFingerprint(item);
    const known = answered.get(fingerprint);
    if (known) places.set(item.key, known);
    else if (!missing.has(item.key)) missing.set(item.key, { item, fingerprint });
  }
  const queue = [...missing.values()];
  for (let index = 0; index < queue.length; index += ARTICLE_PLACE_REQUEST_LIMIT)
    for (const [key, place] of await readPlaces(queue.slice(index, index + ARTICLE_PLACE_REQUEST_LIMIT), signal)) places.set(key, place);
  return places;
}

/** An article whose place is known already (its own retained place) is not asked. */
export type PlaceWish = ArticlePlaceRequestItem & { stored?: ArticlePlaceResult };
/** Same bounded input as the reader. A record ID on its own cannot reuse
 * a place across a correction, translation or changed article body. */
export function knownArticlePlace(wish: PlaceWish): ArticlePlaceResult | undefined {
  return wish.stored ?? answered.get(articlePlaceItemFingerprint(boundArticlePlaceItem(wish)));
}

export type PlacesRead = { /** The list these places belong to. */ wishes: readonly PlaceWish[]; places: ReadonlyMap<string, ArticlePlaceResult>; /** Articles not answered yet. */ waiting: number; /** Articles whose request failed; they are asked again. */ failed: number };
const NOTHING: PlacesRead = { wishes: [], places: new Map(), waiting: 0, failed: 0 };
/** The first request is small, so that the first stories stand after a moment. */
const FIRST_BATCH = 40, SMALL_BATCH = 60, LONGEST_READ_MS = 30_000, RETRY_AFTER_MS = [4_000, 15_000, 60_000, 5 * 60_000];

/** Reads the places of a list that goes on changing (owner, 22 Dec 2026, World Map's Live Geo Feed: "this never loads
 * in"). News arrives from seventeen reads and the wire. Before, each arrival stopped the request in flight and began again,
 * and one failed request emptied the whole list with nobody to ask again. Now a request ends its work whatever arrives
 * meanwhile, each answer shows at once, and only the articles of a failed request are asked again, by itself. */
export class ArticlePlaceReader {
  private read: PlacesRead = NOTHING;
  private wanted = new Map<string, Asked>();
  /** Fingerprints: the server had no answer (nothing to read), or their request failed. */
  private silent = new Set<string>();
  private refused = new Set<string>();
  private readonly requests = new Set<AbortController>();
  private readonly pending = new Set<string>();
  private timer?: ReturnType<typeof setTimeout>;
  private failures = 0;
  private begun = false;
  private paused = false;
  constructor(private readonly changed: (read: PlacesRead) => void, private readonly retryAfterMs: readonly number[] = RETRY_AFTER_MS) {}

  // A resting screen must not drain the queue or start retries. Allow the
  // bounded requests already sent to finish so their exact answers can be
  // reused on return without aborting the shared Memory worker.
  pause() {
    this.paused = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  want(wishes: readonly PlaceWish[]) {
    this.paused = false;
    if (this.read.wishes === wishes) { this.next(); return; }
    const places = new Map<string, ArticlePlaceResult>();
    this.wanted = new Map();
    for (const wish of wishes) {
      const item = boundArticlePlaceItem(wish);
      if (places.has(item.key) || this.wanted.has(item.key)) continue;
      if (wish.stored) { places.set(item.key, wish.stored); continue; }
      const fingerprint = articlePlaceItemFingerprint(item), known = answered.get(fingerprint);
      if (known) places.set(item.key, known);
      else if (!this.silent.has(fingerprint)) this.wanted.set(item.key, { item, fingerprint });
    }
    this.publish(wishes, places);
    void this.next();
  }
  /** Asks the failed ones again now. */
  retry() { if (this.timer) clearTimeout(this.timer); this.timer = undefined; this.refused.clear(); this.publish(this.read.wishes, this.read.places); void this.next(); }
  stop() {
    for (const request of this.requests) request.abort();
    this.requests.clear(); this.pending.clear();
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined; this.wanted.clear(); this.refused.clear(); this.read = NOTHING;
  }

  private publish(wishes: readonly PlaceWish[], places: ReadonlyMap<string, ArticlePlaceResult>) {
    // While the service does not answer, nothing is being read: every open article counts as failed.
    let failed = this.failures > 1 && this.refused.size ? this.wanted.size : 0;
    if (!failed) for (const { fingerprint } of this.wanted.values()) if (this.refused.has(fingerprint)) failed += 1;
    this.read = { wishes, places, waiting: this.wanted.size - failed, failed };
    this.changed(this.read);
  }
  private next() {
    if (this.paused) return;
    // The small foreground read needn't wait for the bulk lookup, or vice versa.
    // Share the local resolver across at most two batches. One failure removes
    // the second slot, two failures pause all new work until retry.
    while (this.requests.size < (this.failures ? 1 : 2) && (this.failures < 2 || !this.refused.size)) {
      const size = !this.begun ? FIRST_BATCH : this.failures ? SMALL_BATCH : ARTICLE_PLACE_REQUEST_LIMIT;
      const batch: Asked[] = [];
      for (const entry of this.wanted.values()) {
        if (this.pending.has(entry.fingerprint) || this.refused.has(entry.fingerprint)) continue;
        this.pending.add(entry.fingerprint);
        batch.push(entry);
        if (batch.length === size) break;
      }
      if (!batch.length) break;
      this.begun = true;
      const request = new AbortController();
      this.requests.add(request);
      void this.resolve(batch, request);
    }
    if (!this.requests.size) this.askLater();
  }
  private async resolve(batch: Asked[], request: AbortController) {
    let read: Map<string, ArticlePlaceResult> | undefined;
    try { read = await readPlaces(batch, AbortSignal.any([request.signal, AbortSignal.timeout(LONGEST_READ_MS)])); }
    catch { if (request.signal.aborted) return; }
    if (!this.requests.delete(request)) return;
    for (const { fingerprint } of batch) this.pending.delete(fingerprint);
    const places = new Map(this.read.places);
    if (read) this.failures = 0; else this.failures += 1;
    for (const { item, fingerprint } of batch) {
      if (this.wanted.get(item.key)?.fingerprint !== fingerprint) continue;
      if (!read) { this.refused.add(fingerprint); continue; }
      const place = read.get(item.key);
      if (!place) { if (this.silent.size >= 300) this.silent.clear(); this.silent.add(fingerprint); }
      this.wanted.delete(item.key);
      if (place) places.set(item.key, place);
    }
    // Leave completed answers in the bounded fingerprint store while
    // hidden. Reconcile only the still-wanted list when shown.
    if (this.paused) { this.read = NOTHING; return; }
    this.publish(this.read.wishes, places);
    void this.next();
  }
  private askLater() {
    if (this.timer || !this.refused.size) return;
    const wait = this.retryAfterMs[Math.min(Math.max(0, this.failures - 1), this.retryAfterMs.length - 1)];
    this.timer = setTimeout(() => { this.timer = undefined; this.refused.clear(); this.publish(this.read.wishes, this.read.places); void this.next(); }, wait);
  }
}

/** The places of a list of articles, as they are read. `wishes` keeps its identity while the list is the same. */
export function useArticlePlaces(wishes: readonly PlaceWish[]) {
  const [read, setRead] = useState(NOTHING), reader = useMemo(() => new ArticlePlaceReader(setRead), []);
  const shown = useScreenShown();
  useEffect(() => { if (shown) reader.want(wishes); else reader.pause(); }, [reader, wishes, shown]);
  useEffect(() => () => reader.stop(), [reader]);
  return { read, retry: () => reader.retry() };
}
