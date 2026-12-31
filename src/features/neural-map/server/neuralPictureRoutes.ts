import fs from 'node:fs';
import path from 'node:path';
import type { Express, RequestHandler } from 'express';
import type { FetchUrl } from '../../world-map/server/datasets/datasetStore';
import { PLACE_IMAGE_USER_AGENT, type PlaceImageCache } from '../../world-map/server/datasets/placeImageCache';
import { readPlacePicture, type PlacePictureLookup } from '../../world-map/server/worldPlaceRoutes';
import { serverReceiveRefusal } from '../../../platform/memory/server/adapter/memoryAdapterRoutes';
import { identityPictureEligible } from '../../../shared/memoryIdentityPicture';

/** A record's picture for its Neural Map token (owner, 12 Dec 2026: "give each node a pfp (cropped and aligned
 * properly)"). Only a picture the record itself names:
 * - a place record's Commons photo, as World Map's place card shows it (the same kept copy and licence);
 * - for a record with a Wikidata item in its identifiers (people and organizations the news intake resolved), the item's
 *   own image (P18) or, for an organization without one, its logo (P154).
 * A name is never searched for a picture: a namesake's photo would state an identity the record does not have.
 * Private records get no picture. The files are the World Map Commons cache (licence and author kept with each); the
 * Wikidata answers (item → file) are kept in one small file, at most 5,000 items. Nothing here calls a model. */

type Store = Parameters<typeof readPlacePicture>[0];
export type RecordPicture = { state: 'ready'; src: string; kind: 'photo' | 'logo'; width: number; height: number;
  credit: { artist: string | null; licence: string | null; licenceUrl: string | null; pageUrl: string | null; attributionRequired: boolean } }
  | { state: 'none' | 'failed' | 'not_checked'; reason: string };
type Named = { file: string; kind: 'photo' | 'logo' } | null;

const QID = /^Q[1-9][0-9]{0,11}$/;
const PRIVATE = /^(private|sensitive|restricted|confidential|secret)$/i;
const WIKIDATA_API = 'https://www.wikidata.org/w/api.php';
const BATCH = 50, BATCH_WAIT_MS = 40, KEPT = 5000, RETRY_MS = 24 * 60 * 60_000;
/** Commons files that are not a picture of the subject: signatures, maps, coats of arms, flags. */
const NOT_A_PORTRAIT = /signature|unterschrift|firma|\bmap\b|locator|coat[ _]of[ _]arms|\bflag\b|\.svg$/i;

/** The file a Wikidata item names for its subject, asked in batches of 50 items (one request), kept on disk. */
export class WikidataPictureNames {
  private kept = new Map<string, { named: Named; at: number }>();
  private loaded = false;
  private waiting = new Map<string, { resolve: (value: Named | undefined) => void }[]>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** `allowed`: whether Wikidata may be asked now (World Map's dataset intake switch, as for place pictures). While it
   * is off, kept answers still serve and nothing new is asked. */
  constructor(private readonly options: { fetchUrl: FetchUrl; file: string; now?: () => number; allowed?: () => boolean }) {}
  /** Whether a record with no kept answer can be asked about now. */
  asking() { return this.options.allowed?.() ?? true; }
  private now() { return this.options.now?.() ?? Date.now(); }
  private load() {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const saved = JSON.parse(fs.readFileSync(this.options.file, 'utf8')) as Record<string, { named: Named; at: number }>;
      for (const [qid, entry] of Object.entries(saved)) if (QID.test(qid) && entry && typeof entry.at === 'number') this.kept.set(qid, entry);
    } catch { /* nothing kept yet */ }
  }
  private save() {
    while (this.kept.size > KEPT) this.kept.delete(this.kept.keys().next().value!);
    try { fs.mkdirSync(path.dirname(this.options.file), { recursive: true }); fs.writeFileSync(this.options.file, JSON.stringify(Object.fromEntries(this.kept)), { mode: 0o600 }); } catch { /* asked again next time */ }
  }
  /** Previously retained Wikidata answer, without scheduling a network read. */
  cachedName(qid: string): Named | undefined {
    this.load();
    return this.kept.get(qid)?.named;
  }
  /** The item's picture file; null: the item has none; undefined: Wikidata could not be asked now. */
  name(qid: string): Promise<Named | undefined> {
    this.load();
    const held = this.kept.get(qid);
    // A found file is kept; "no picture" is asked again after a day (the item may gain one).
    if (held && (held.named || this.now() - held.at < RETRY_MS)) return Promise.resolve(held.named);
    if (!this.asking()) return Promise.resolve(held ? held.named : undefined);
    return new Promise(resolve => {
      const list = this.waiting.get(qid) || [];
      list.push({ resolve }); this.waiting.set(qid, list);
      if (this.waiting.size >= BATCH) this.flush();
      else this.timer ||= setTimeout(() => this.flush(), BATCH_WAIT_MS);
    });
  }
  private flush() {
    clearTimeout(this.timer); this.timer = undefined;
    const batch = [...this.waiting].slice(0, BATCH);
    for (const [qid] of batch) this.waiting.delete(qid);
    if (this.waiting.size) this.timer = setTimeout(() => this.flush(), BATCH_WAIT_MS);
    void this.ask(batch.map(([qid]) => qid)).then(found => {
      for (const [qid, callers] of batch) for (const { resolve } of callers) resolve(found ? found.get(qid) ?? null : undefined);
    });
  }
  private async ask(qids: string[]): Promise<Map<string, Named> | null> {
    try {
      const query = new URLSearchParams({ action: 'wbgetentities', ids: qids.join('|'), props: 'claims', format: 'json', formatversion: '2' });
      const answer = await this.options.fetchUrl(`${WIKIDATA_API}?${query}`, { headers: { 'User-Agent': PLACE_IMAGE_USER_AGENT, Accept: 'application/json' } }, { timeoutMs: 15_000 });
      if (!answer.ok) return null;
      const entities = ((await answer.json()) as { entities?: Record<string, { claims?: Record<string, unknown[]> }> }).entities || {};
      const found = new Map<string, Named>();
      for (const qid of qids) {
        const named = pictureFromClaims(entities[qid]?.claims);
        found.set(qid, named);
        this.kept.set(qid, { named, at: this.now() });
      }
      this.save();
      return found;
    } catch { return null; }
  }
}

const fileValues = (claims: Record<string, unknown[]> | undefined, property: string) => (claims?.[property] || [])
  .filter(claim => (claim as { rank?: string }).rank !== 'deprecated')
  .sort((a, b) => Number((b as { rank?: string }).rank === 'preferred') - Number((a as { rank?: string }).rank === 'preferred'))
  .map(claim => (claim as { mainsnak?: { datavalue?: { value?: unknown } } }).mainsnak?.datavalue?.value)
  .filter((value): value is string => typeof value === 'string' && value.length > 4 && value.length < 300);
/** The item's own image (P18) unless it is a signature, map, arms or flag; otherwise its logo (P154), shown whole. */
export function pictureFromClaims(claims: Record<string, unknown[]> | undefined): Named {
  const photo = fileValues(claims, 'P18').find(file => !NOT_A_PORTRAIT.test(file));
  if (photo) return { file: photo, kind: 'photo' };
  const logo = fileValues(claims, 'P154')[0];
  return logo ? { file: logo, kind: 'logo' } : null;
}

const PICTURE_FILE = '/api/neural-map/records/picture-file/';
export async function readRecordPicture(store: Store, images: PlaceImageCache, names: WikidataPictureNames, objectId: string, signal?: AbortSignal, lookup?: PlacePictureLookup, keptOnly = false): Promise<RecordPicture | null> {
  const object = store.getWorldMemoryObject(objectId);
  if (!object) return null;
  if (PRIVATE.test(String((object as { sensitivity?: unknown }).sensitivity || ''))) return { state: 'none', reason: 'A private record shows no picture.' };
  const metadata = (object.metadata || {}) as Record<string, any>;
  // Unified Files shows a subject's own already retained picture. In this mode use neither the place lookups
  // nor the network-backed Wikidata/Commons cache fills. Revalidate the exact canonical record at read time.
  if (keptOnly && (object.id !== objectId || !identityPictureEligible(object) || !['person', 'organization', 'company'].includes(object.subtype)
    || (object.subtype === 'person' && object.sensitivity !== 'public'))) return { state: 'none', reason: 'No eligible identity picture.' };
  // A place record: World Map's place photo.
  if (!keptOnly && (metadata.wikidata?.picture || typeof object.identifiers?.geonames === 'string')) {
    const place = await readPlacePicture(store, images, objectId, signal, lookup);
    if (place?.state === 'ready') return { state: 'ready', src: PICTURE_FILE + place.src.split('/').pop(), kind: 'photo', width: place.width, height: place.height, credit: place.credit };
    if (place) return { state: place.state === 'not_checked' ? 'not_checked' : place.state === 'failed' ? 'failed' : 'none', reason: place.reason };
  }
  const qid = typeof object.identifiers?.wikidata === 'string' ? object.identifiers.wikidata : '';
  if (!QID.test(qid)) return { state: 'none', reason: 'This record names no picture.' };
  if (keptOnly) {
    const named = names.cachedName(qid);
    const wanted = object.subtype === 'person' ? 'photo' : 'logo';
    if (!named || named.kind !== wanted) return { state: 'none', reason: 'No retained picture of this identity.' };
    const meta = images.cached(named.file);
    if (!meta) return { state: 'none', reason: 'No retained copy of this picture.' };
    return { state: 'ready', src: PICTURE_FILE + meta.key, kind: named.kind, width: meta.width, height: meta.height,
      credit: { artist: meta.artist, licence: meta.licence, licenceUrl: meta.licenceUrl, pageUrl: meta.pageUrl, attributionRequired: meta.attributionRequired } };
  }
  const named = await names.name(qid);
  if (named === undefined) return names.asking() ? { state: 'failed', reason: 'Wikidata could not be reached.' } : { state: 'not_checked', reason: 'Picture lookups are off.' };
  if (!named) return { state: 'none', reason: 'Its Wikidata item has no picture.' };
  const result = await images.ensure(named.file, signal);
  if (result.state !== 'ready') return { state: 'failed', reason: result.reason };
  const { meta } = result;
  return { state: 'ready', src: PICTURE_FILE + meta.key, kind: named.kind, width: meta.width, height: meta.height,
    credit: { artist: meta.artist, licence: meta.licence, licenceUrl: meta.licenceUrl, pageUrl: meta.pageUrl, attributionRequired: meta.attributionRequired } };
}

export function registerNeuralPictureRoutes(app: Express, deps: { read: RequestHandler; store: () => Store; images: () => PlaceImageCache; names: () => WikidataPictureNames; lookup?: PlacePictureLookup; receiveRefusal?: () => string | null }) {
  // These are Neural Map's reads of Unified Memory: the operator's "Read from Memory" switch for Neural Map stops them.
  const refused = deps.receiveRefusal || (() => serverReceiveRefusal('neural-map'));
  const readingOff: RequestHandler = (_req, res, next) => {
    const reason = refused();
    if (reason) return void res.status(409).json({ error: reason, adapter: { featureId: 'neural-map', direction: 'receive' } });
    next();
  };
  app.get('/api/neural-map/records/picture/:objectId', deps.read, readingOff, async (req, res) => {
    if (/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) return void res.status(403).json({ error: 'Record pictures require the local operator.' });
    const objectId = String(req.params.objectId || '');
    if (!/^[A-Za-z0-9_:.-]{4,160}$/.test(objectId)) return void res.status(400).json({ error: 'A Unified Memory record ID is required.' });
    try {
      // Bounded by time, not by this request: a fetch shared by every viewer of one file finishes for the next view.
      const picture = await readRecordPicture(deps.store(), deps.images(), deps.names(), objectId, AbortSignal.timeout(20_000), deps.lookup, req.query.kept === '1');
      if (!picture) return void res.status(404).json({ error: 'This record is not in Unified Memory.' });
      res.setHeader('Cache-Control', picture.state === 'ready' && req.query.kept !== '1' ? 'private, max-age=600' : 'no-store');
      res.json(picture);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Picture read failed.' });
    }
  });
  /** The kept picture's bytes, by the key the picture route gives. Immutable: a new file gets a new key. */
  app.get('/api/neural-map/records/picture-file/:key', deps.read, readingOff, (req, res) => {
    const kept = deps.images().bytesPath(String(req.params.key || ''));
    if (!kept) return void res.status(404).end();
    res.setHeader('Content-Type', kept.mime);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.sendFile(kept.path);
  });
}
