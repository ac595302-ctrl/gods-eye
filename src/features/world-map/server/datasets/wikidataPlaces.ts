import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { SliceSizer } from '../../../../platform/memory/server/sliceSizer';
import type { WorldDatasetSpec } from './catalog';
import { commitDatasetBatch, datasetRevision, datasetRevisionObject, fmt, ingestDatasetSource } from './datasetRecords';
import type { DatasetManifest, FetchUrl } from './datasetStore';
import { PLACE_IMAGE_USER_AGENT, type PlaceImageCache } from './placeImageCache';

/** A photo and a position for every place record (owner, 27 Nov 2026: "a relevant image (Houston gets properly cropped
 * downtown as an example and do this for every location)"). For each GeoNames place in Unified Memory the pass asks
 * Wikidata, 400 places per query, for the item with that GeoNames ID (P1566) and its pictures: page banner (P948),
 * panoramic view (P4291), image (P18) and aerial view (P8592). The first usable one in that order is named on the place
 * record; a collage (Houston's P18 is "Houston montage.jpg") is used only when nothing else exists, and maps, flags,
 * seals and drawings never. A place with no position of its own (a state, county or country) also gets the item's
 * coordinate (P625) as `metadata.location`, which the map reads. The record keeps the file name, not the image: the
 * place card fetches the sized photo with its Commons licence and author on first view (`placeImageCache.ts`), and the
 * pass fetches ahead only for countries, capitals and cities of a million or more.
 *
 * Wikidata statements are CC0. Each pass is one dataset revision (its source names the query, never the answers); a
 * place is checked again after `recheckDays`. The pass can stop after any query and continues from its saved cursor. */

export const WIKIDATA_PLACES: WorldDatasetSpec = {
  id: 'wikidata-places', title: 'Wikidata place pictures and positions', publisher: 'Wikidata', publisherUrl: 'https://www.wikidata.org/',
  licence: 'CC0-1.0', licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
  licenceSeen: { how: 'seen', on: '2026-11-27', note: 'Wikidata statements are CC0; each picture keeps its own Wikimedia Commons licence, read with the picture.' },
  attribution: 'Wikidata (wikidata.org), CC0; pictures from Wikimedia Commons under their own licences', files: [], recheckDays: 180,
  gives: 'Each place\'s Wikidata item, its best photo (banner, panorama, main image or aerial view; a collage only when nothing else exists) and a position for places that have none.',
};

const SPARQL = 'https://query.wikidata.org/sparql';
const BATCH = 400, PAUSE_BETWEEN_QUERIES_MS = 1_200;
export const PICTURE_PROPERTIES = ['P948', 'P4291', 'P18', 'P8592'] as const;
export type PictureProperty = typeof PICTURE_PROPERTIES[number];
export interface PlacePicture { property: PictureProperty; file: string; collage?: true }

const COLLAGE = /montage|collage|mosaic|montaje|montagem|composite|composici/i;
// Pictures that are not photographs of the place: maps, flags, seals, coats of arms, logos, drawings.
const NOT_A_PHOTO = /\.(svg|gif)$|\b(map|karte|carte|mapa|locator|location|flag|bandera|drapeau|seal|coat of arms|escudo|wappen|blason|logo|emblem|diagram)\b/i;

/** The picture for a place's card: the first usable one in property order, a collage only as the last resort. */
export function choosePlacePicture(values: Partial<Record<PictureProperty, string[]>>): PlacePicture | null {
  for (const property of PICTURE_PROPERTIES) {
    const file = (values[property] || []).find(name => !NOT_A_PHOTO.test(name) && !COLLAGE.test(name));
    if (file) return { property, file };
  }
  const collage = (values.P18 || []).find(name => !NOT_A_PHOTO.test(name));
  return collage ? { property: 'P18', file: collage, collage: true } : null;
}

export function placePicturesQuery(geonamesIds: string[]) {
  const ids = geonamesIds.filter(id => /^\d{1,10}$/.test(id));
  const concat = (variable: string, as: string) => `(GROUP_CONCAT(DISTINCT ?${variable};separator="|") AS ?${as})`;
  return `SELECT ?gn ?item ${concat('banner', 'P948')} ${concat('pano', 'P4291')} ${concat('image', 'P18')} ${concat('aerial', 'P8592')} (SAMPLE(?coord) AS ?P625) WHERE {
 VALUES ?gn { ${ids.map(id => `"${id}"`).join(' ')} }
 ?item wdt:P1566 ?gn .
 OPTIONAL { ?item wdt:P948 ?banner } OPTIONAL { ?item wdt:P4291 ?pano } OPTIONAL { ?item wdt:P18 ?image } OPTIONAL { ?item wdt:P8592 ?aerial } OPTIONAL { ?item wdt:P625 ?coord }
} GROUP BY ?gn ?item`;
}

const fileName = (url: string) => { const tail = url.split('/Special:FilePath/')[1]; try { return tail ? decodeURIComponent(tail) : null; } catch { return null; } };
export interface PlaceAnswer { qid: string; picture: PlacePicture | null; point: { lat: number; lng: number } | null }

/** Wikidata's answer per GeoNames ID. Two items with one GeoNames ID: the one with a picture and a position, then the
 * lower Q number. */
export function readPlacePictures(json: any): Map<string, PlaceAnswer> {
  const found = new Map<string, PlaceAnswer & { score: number; number: number }>();
  for (const row of json?.results?.bindings || []) {
    const gn = String(row.gn?.value || ''), qid = String(row.item?.value || '').split('/').pop() || '';
    if (!gn || !/^Q\d+$/.test(qid)) continue;
    const values: Partial<Record<PictureProperty, string[]>> = {};
    for (const property of PICTURE_PROPERTIES) values[property] = String(row[property]?.value || '').split('|').map(fileName).filter((name): name is string => Boolean(name));
    const coordinate = /^Point\(([-\d.eE+]+) ([-\d.eE+]+)\)$/.exec(String(row.P625?.value || ''));
    const lng = coordinate ? Number(coordinate[1]) : NaN, lat = coordinate ? Number(coordinate[2]) : NaN;
    const point = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
    const picture = choosePlacePicture(values), score = (picture ? 2 : 0) + (point ? 1 : 0), number = Number(qid.slice(1));
    const held = found.get(gn);
    if (!held || score > held.score || (score === held.score && number < held.number)) found.set(gn, { qid, picture, point, score, number });
  }
  return new Map([...found].map(([gn, { qid, picture, point }]) => [gn, { qid, picture, point }]));
}

/** One place's picture now, for a place card opened before the pass reached it: one small query, answers kept for the
 * session (at most 2,000), concurrent asks for one place shared. Not written to the record: the pass does that. `null`:
 * Wikidata has no item for this GeoNames ID. */
const looked = new Map<string, Promise<PlaceAnswer | null>>();
export function lookupPlacePicture(fetchUrl: FetchUrl, geonamesId: string, signal?: AbortSignal): Promise<PlaceAnswer | null> {
  if (!/^\d{1,10}$/.test(geonamesId)) return Promise.resolve(null);
  const held = looked.get(geonamesId);
  if (held) return held;
  const work = (async () => {
    const response = await fetchUrl(SPARQL, { method: 'POST', headers: { 'User-Agent': PLACE_IMAGE_USER_AGENT, Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ query: placePicturesQuery([geonamesId]) }).toString() }, { timeoutMs: 15_000, signal });
    if (!response.ok) throw Error(`Wikidata answered ${response.status}.`);
    return readPlacePictures(await response.json()).get(geonamesId) || null;
  })();
  looked.set(geonamesId, work);
  work.catch(() => looked.delete(geonamesId));
  if (looked.size > 2_000) looked.delete(looked.keys().next().value as string);
  return work;
}

type Store = Pick<IntelRuntimeStore, 'readRegistryPlacesAfter' | 'upsertWorldMemoryObjects' | 'ingestWorldMemoryEnvelopeV2' | 'commitWorldMemoryPromotionBatch' | 'getWorldMemoryObject'>;
interface PassState {
  revision: string; startedAt: string; afterRowid: number; done: boolean; completedAt: string | null; sourceId: string | null; retryAfter: string | null;
  counts: { checked: number; items: number; pictures: number; collagesOnly: number; positions: number; notInWikidata: number };
  prefetch: string[]; prefetched: number; prefetchFailed: number;
  /** When the fetch-ahead list was rebuilt after failures (once per pass). */
  refilledAt?: string | null;
}
export type WikidataPlacesResult = { status: 'kept' | 'stopped' | 'withdrawn' | 'waiting'; moreWork: boolean; counts: PassState['counts']; prefetchLeft: number };

const QUERY_TEXT = placePicturesQuery(['0']).replace(/"0"/, '<GeoNames IDs>');
const sleep = (ms: number, signal: AbortSignal) => new Promise<void>(resolve => { const timer = setTimeout(resolve, ms); signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true }); });

export class WikidataPlacePictures {
  constructor(private readonly deps: { store: () => Store; fetchUrl: FetchUrl; directory: string; images: PlaceImageCache; now?: () => Date }) {}
  private get statePath() { return path.join(this.deps.directory, 'wikidata-places', 'state.json'); }
  state(): PassState | null { try { return JSON.parse(fs.readFileSync(this.statePath, 'utf8')); } catch { return null; } }
  private save(state: PassState) { fs.mkdirSync(path.dirname(this.statePath), { recursive: true }); fs.writeFileSync(this.statePath, JSON.stringify(state)); }

  private manifest(state: PassState): DatasetManifest {
    return { contract: 'world-dataset-files/v1', datasetId: WIKIDATA_PLACES.id, revision: state.revision, fetchedAt: state.startedAt, publishedAt: null,
      files: [{ name: 'Wikidata query: pictures and coordinate of the item with each GeoNames ID (P1566)', url: SPARQL, bytes: QUERY_TEXT.length,
        sha256: createHash('sha256').update(QUERY_TEXT).digest('hex'), lastModified: null, etag: null }] };
  }

  async run(signal: AbortSignal, pause: () => Promise<void>): Promise<WikidataPlacesResult> {
    const now = () => this.deps.now?.() || new Date();
    let state = this.state();
    if (state?.retryAfter && Date.parse(state.retryAfter) > now().getTime()) return { status: 'waiting', moreWork: true, counts: state.counts, prefetchLeft: state.prefetch.length };
    const fresh = (at: string | null | undefined) => Boolean(at && now().getTime() - Date.parse(at) < WIKIDATA_PLACES.recheckDays * 86_400_000);
    if (!state || (state.done && !fresh(state.completedAt) && !state.prefetch.length)) {
      const day = now().toISOString().slice(0, 10);
      state = { revision: day, startedAt: now().toISOString(), afterRowid: 0, done: false, completedAt: null, sourceId: null, retryAfter: null,
        counts: { checked: 0, items: 0, pictures: 0, collagesOnly: 0, positions: 0, notInWikidata: 0 }, prefetch: [], prefetched: 0, prefetchFailed: 0 };
    }
    const store = this.deps.store();
    if (!state.done) {
      const revision = datasetRevision(store, WIKIDATA_PLACES, this.manifest(state));
      if (revision.withdrawn) { state.done = true; state.completedAt = now().toISOString(); this.save(state); return { status: 'withdrawn', moreWork: false, counts: state.counts, prefetchLeft: 0 }; }
      state.sourceId ||= ingestDatasetSource(store, WIKIDATA_PLACES, this.manifest(state), 'Pictures and positions of GeoNames places, from the Wikidata item with each place\'s GeoNames ID.');
      this.save(state);
      while (!signal.aborted) {
        await pause();
        const rows = store.readRegistryPlacesAfter(state.afterRowid, BATCH);
        if (!rows.length) { this.finish(store, state, now()); break; }
        const due = rows.filter(row => row.geonames && /^\d{1,10}$/.test(String(row.geonames)) && !fresh(row.checkedAt));
        if (due.length) {
          const answer = await this.ask(due.map(row => String(row.geonames)), signal);
          if (answer === 'aborted') break;
          if (typeof answer === 'object' && 'retryAfter' in answer) { state.retryAfter = answer.retryAfter; this.save(state); return { status: 'waiting', moreWork: true, counts: state.counts, prefetchLeft: state.prefetch.length }; }
          const updates = due.map(row => {
            const found = (answer as Map<string, PlaceAnswer>).get(String(row.geonames)) || null;
            const needsPosition = row.lat === null && row.locationLat === null;
            state!.counts.checked += 1;
            if (!found) state!.counts.notInWikidata += 1;
            else {
              state!.counts.items += 1;
              if (found.picture) { state!.counts.pictures += 1; if (found.picture.collage) state!.counts.collagesOnly += 1; }
              if (needsPosition && found.point) state!.counts.positions += 1;
              const tier = row.subtype === 'country' || row.featureCode === 'PPLC' || (row.population ?? 0) >= 1_000_000;
              if (tier && found.picture && !this.deps.images.cached(found.picture.file)) state!.prefetch.push(found.picture.file);
            }
            return { id: row.id, canonicalKey: row.canonicalKey, kind: row.kind, subtype: row.subtype, displayLabel: row.displayLabel,
              ...(found && !row.wikidata ? { identifiers: { wikidata: found.qid } } : {}),
              // Provenance stays in the record (`pass` names the dataset revision) rather than a source link per place:
              // a link and its confidence row tripled the cost, 1.4 KB per place on a clone of the operator store.
              // `pass` is the day the pass began: the dataset revision, and the date the place counts as checked.
              metadata: { wikidata: { pass: state!.revision, qid: found?.qid || null, picture: found?.picture || null },
                ...(found?.point && needsPosition ? { location: { lat: found.point.lat, lng: found.point.lng, source: 'Wikidata P625' } } : {}) } };
          });
          const sizer = new SliceSizer({ start: 50, max: 300 });
          for (let index = 0; index < updates.length;) { await pause(); index += sizer.take(updates, index, slice => store.upsertWorldMemoryObjects(slice as any)); }
        }
        state.afterRowid = rows[rows.length - 1].rowid;
        this.save(state);
        if (due.length) await sleep(PAUSE_BETWEEN_QUERIES_MS, signal);
      }
    }
    // Photos that failed to fetch ahead (before busy-server failures were retried, 28 Nov 2026) are queued again once:
    // the places most often opened (countries, capitals, a million people or more) whose photo is not kept.
    if (state.done && !state.prefetch.length && state.prefetchFailed > 0 && !state.refilledAt) {
      const files = new Set<string>();
      for (let after = 0; !signal.aborted;) {
        await pause();
        const rows = store.readRegistryPlacesAfter(after, 2_000);
        if (!rows.length) break;
        after = rows[rows.length - 1].rowid;
        for (const row of rows) {
          if (!(row.subtype === 'country' || row.featureCode === 'PPLC' || (row.population ?? 0) >= 1_000_000)) continue;
          const file = (store.getWorldMemoryObject(row.id)?.metadata as Record<string, any> | undefined)?.wikidata?.picture?.file;
          if (typeof file === 'string' && !this.deps.images.cached(file)) files.add(file);
        }
      }
      if (signal.aborted) { this.save(state); return { status: 'stopped', moreWork: true, counts: state.counts, prefetchLeft: state.prefetch.length }; }
      state.prefetch = [...files]; state.prefetchFailed = 0; state.refilledAt = now().toISOString();
      this.save(state);
    }
    // Photos fetched ahead for the places most often opened, one image at a time.
    while (!signal.aborted && state.prefetch.length) {
      await pause();
      const file = state.prefetch[0];
      // Commons details for the next 50 in one request; then only the image itself is fetched per photo.
      const busy = await this.deps.images.prepare(state.prefetch.slice(0, 50), signal);
      if (signal.aborted) break;
      if (busy) { state.retryAfter = busy.retryAfter; this.save(state); break; }
      const result = await this.deps.images.ensure(file, signal);
      if (signal.aborted) break;
      // A busy server (429, outage) keeps the file queued and pauses fetching ahead until its retry time.
      if (result.state === 'failed' && result.transient) { state.retryAfter = result.retryAfter; this.save(state); break; }
      state.prefetch.shift();
      if (result.state === 'ready') state.prefetched += 1; else state.prefetchFailed += 1;
      this.save(state);
      await sleep(1_500, signal);
    }
    this.save(state);
    return { status: state.done ? 'kept' : 'stopped', moreWork: !state.done || state.prefetch.length > 0, counts: state.counts, prefetchLeft: state.prefetch.length };
  }

  private async ask(ids: string[], signal: AbortSignal): Promise<Map<string, PlaceAnswer> | { retryAfter: string } | 'aborted'> {
    try {
      const response = await this.deps.fetchUrl(SPARQL, { method: 'POST', headers: { 'User-Agent': PLACE_IMAGE_USER_AGENT, Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ query: placePicturesQuery(ids) }).toString() }, { timeoutMs: 60_000, signal });
      if (response.status === 429 || response.status >= 500) {
        const seconds = Number(response.headers.get('retry-after')) || 15 * 60;
        return { retryAfter: new Date((this.deps.now?.() || new Date()).getTime() + Math.min(seconds, 6 * 3600) * 1000).toISOString() };
      }
      if (!response.ok) throw Error(`Wikidata answered ${response.status}.`);
      return readPlacePictures(await response.json());
    } catch (error) {
      if (signal.aborted) return 'aborted';
      throw error;
    }
  }

  private finish(store: Store, state: PassState, at: Date) {
    const { counts } = state;
    commitDatasetBatch(store, WIKIDATA_PLACES, this.manifest(state), state.sourceId!, 'dataset', [datasetRevisionObject(WIKIDATA_PLACES, this.manifest(state), state.sourceId!, { complete: true, coverage: counts,
      description: `${WIKIDATA_PLACES.title}, pass of ${state.revision}: ${fmt(counts.checked)} places checked, ${fmt(counts.items)} found in Wikidata, ${fmt(counts.pictures)} with a picture `
        + `(${fmt(counts.collagesOnly)} only a collage) and ${fmt(counts.positions)} positions added to places that had none. Pictures are named on each place record and fetched from Wikimedia Commons when shown.`,
      geography: { precision: 'point', levels: ['country', 'region', 'district', 'locality'] } })], []);
    state.done = true; state.completedAt = at.toISOString(); state.retryAfter = null;
    this.save(state);
  }
}
