import type { Express, RequestHandler } from 'express';
import type { IntelRuntimeStore } from '../../../platform/memory/server/intelRuntimeStore';
import { countryRecordKey, memoryObjectIdForKey } from './worldBankMemory';
import type { WorldPlaceFigure, WorldPlacePicture, WorldPlaceView } from '../contracts/worldPlaceView';
import type { PlaceImageCache } from './datasets/placeImageCache';
import type { PlaceAnswer } from './datasets/wikidataPlaces';
import { serverReceiveRefusal } from '../../../platform/memory/server/adapter/memoryAdapterRoutes';
import type { HierarchyFamily } from '../../../shared/memoryHierarchy';

type Store = Pick<IntelRuntimeStore, 'getWorldMemoryObject' | 'readWorldMemoryHierarchyLinks' | 'readWorldMemoryRecordsInHierarchyScope' | 'getWorldMemoryRelation'> & Partial<Pick<IntelRuntimeStore, 'readPlacePopulations' | 'listWorldMemoryRelations'>>;

const FIGURE_RECORDS = 24, CHILDREN = 500, NEWS = 8;

/** One place's Unified Memory view for the World Map inspector: the record, its parents and first children, and the
 * dataset figures that describe it. Read-only; nothing here writes or calls a provider. */
export function readWorldPlace(store: Store, objectId: string): WorldPlaceView | null {
  const object = store.getWorldMemoryObject(objectId);
  if (!object) return null;
  const parents = store.readWorldMemoryHierarchyLinks(object.id, { direction: 'parents', limit: 20 }).links;
  const children = store.readWorldMemoryHierarchyLinks(object.id, { direction: 'children', limit: CHILDREN });
  // Towns and cities largest first (by the registry's population), then the divisions by name: a state's card leads
  // with Houston and Dallas, not Abilene and Addison.
  const townLinks = children.links.filter(link => link.level === 'locality');
  const people = store.readPlacePopulations?.(townLinks.map(link => link.childId)) || new Map<string, number>();
  const towns = townLinks.map(link => ({ link, people: people.get(link.childId) ?? -1 })).sort((a, b) => b.people - a.people).map(entry => entry.link);
  const orderedChildren = [...towns, ...children.links.filter(link => link.level !== 'locality')];
  const own = store.readWorldMemoryRecordsInHierarchyScope({ scope: { objectId: object.id }, relationTypes: ['describes'], kinds: ['dataset'], limit: FIGURE_RECORDS, policyProfile: 'operator-catalog' });
  const figures: WorldPlaceFigure[] = [];
  for (const entry of own.records) for (const link of entry.links) {
    if (link.memberId !== object.id) continue;
    const metadata = (store.getWorldMemoryRelation(link.relationId) as any)?.metadata;
    // One figure per link (World Bank), or every figure of a dataset revision for this place on one link (point datasets).
    const observations: any[] = Array.isArray(metadata?.observations) ? metadata.observations : metadata?.observation ? [metadata.observation] : [];
    for (const observation of observations) {
      if (!observation || typeof observation.value !== 'number' || !Number.isFinite(observation.value)) continue;
      figures.push({ datasetObjectId: entry.objectId, datasetLabel: entry.label, measure: String(observation.measure), label: String(observation.label || observation.measure),
        value: observation.value, unit: String(observation.unit || ''), period: observation.period ? String(observation.period) : null, revision: String(observation.revision || metadata?.revision || ''),
        aggregation: String(observation.aggregation || 'non_additive'), relationId: link.relationId, basis: String(observation.basis || metadata?.basis || 'publisher_value'),
        ...(observation.approximate ? { approximate: true } : {}), ...(observation.note ? { note: String(observation.note) } : {}) });
    }
  }
  // Publisher figures first, by label, newest revision first within one measure (history, not a replacement).
  // Calculated figures after them, by dataset, newest revision first, each revision in the order its rule gives
  // (totals before their parts, latest period first); the sort is stable.
  const datasetName = (figure: WorldPlaceFigure) => figure.datasetLabel.replace(/ · (World Bank )?revision .*$/, '');
  figures.sort((a, b) => {
    const calculatedA = a.basis === 'calculation', calculatedB = b.basis === 'calculation';
    if (calculatedA !== calculatedB) return calculatedA ? 1 : -1;
    return calculatedA ? datasetName(a).localeCompare(datasetName(b)) || b.revision.localeCompare(a.revision) : a.label.localeCompare(b.label) || b.revision.localeCompare(a.revision);
  });
  const placeFamilies: HierarchyFamily[] = object.subtype === 'continent' ? ['grouping','place'] : ['place'];
  const scope = { objectId: object.id, includeDescendants: { families: placeFamilies, composeFamilies: object.subtype === 'continent', maxDepth: 4 } };
  const below = store.readWorldMemoryRecordsInHierarchyScope({ scope, relationTypes: ['describes'], kinds: ['dataset'], limit: 1, policyProfile: 'operator-catalog' });
  // Articles tagged with this place or a place under it (through the news place topic that names it), newest first.
  const reported = store.readWorldMemoryRecordsInHierarchyScope({ scope, relationTypes: ['tagged_with', 'mentions', 'reports_on'],
    kinds: ['evidence'], subtypes: ['news_article'], limit: NEWS, policyProfile: 'operator-catalog' });
  const labelOf = new Map<string, string>([[object.id, object.displayLabel]]);
  const nameOf = (id: string) => { if (!labelOf.has(id)) labelOf.set(id, store.getWorldMemoryObject(id)?.displayLabel || ''); return labelOf.get(id)!; };
  const news = { total: reported.total, items: reported.records.map(record => {
    const link = record.links.find(item => item.memberId === object.id) || record.links[0];
    return { objectId: record.objectId, label: record.label, updatedAt: record.updatedAt, via: link && link.memberId !== object.id ? { objectId: link.memberId, label: nameOf(link.memberId) } : null,
      topic: link && 'through' in link && link.through ? nameOf(link.through.objectId) || null : null };
  }) };
  const metadata = (object.metadata || {}) as Record<string, any>;
  const neighboringPlaces = object.subtype === 'country' ? (store.listWorldMemoryRelations?.({ objectIds: [object.id], query: 'borders', limit: 100, policyProfile: 'operator-catalog' }).relations || [])
    .filter(link => link.relationType === 'borders' && link.direction === 'symmetric' && link.status !== 'rejected' && !['rejected', 'superseded', 'disputed'].includes(link.epistemicStatus))
    .flatMap(link => {
      const otherId = link.sourceObjectId === object.id ? link.targetObjectId : link.sourceObjectId, other = store.getWorldMemoryObject(otherId);
      return other?.kind === 'location' && other.subtype === 'country' ? [{ objectId: other.id, label: other.displayLabel, relationId: link.id, status: link.status,
        revision: typeof link.metadata.revision === 'string' ? link.metadata.revision : undefined, listedAt: typeof link.metadata.listedAt === 'string' ? link.metadata.listedAt : undefined }] : [];
    }) : [];
  const wikidata = metadata.wikidata && typeof metadata.wikidata === 'object' ? metadata.wikidata : null;
  const picture = wikidata?.picture && typeof wikidata.picture.file === 'string' ? { property: String(wikidata.picture.property), file: String(wikidata.picture.file), ...(wikidata.picture.collage ? { collage: true } : {}) } : null;
  return {
    objectId: object.id, label: object.displayLabel, subtype: object.subtype, level: typeof object.metadata?.level === 'string' ? object.metadata.level : null,
    identifiers: Object.fromEntries(Object.entries(object.identifiers || {}).filter(([, value]) => typeof value === 'string')) as Record<string, string>,
    parents: parents.map(link => ({ relationId: link.relationId, objectId: link.parentId, label: link.parentLabel, scheme: link.scheme, level: link.level, validFrom: link.validFrom, validTo: link.validTo, disputed: link.disputed, status: link.status })),
    children: { items: orderedChildren.map(link => ({ relationId: link.relationId, objectId: link.childId, label: link.childLabel, scheme: link.scheme, level: link.level })), more: children.hasMore },
    ...(neighboringPlaces.length ? { neighboringPlaces } : {}),
    figures,
    withDescendants: { records: below.total, places: Math.max(0, below.scope.memberCount - 1), truncated: Boolean(below.scope.truncated) },
    ancestors: placeAncestors(store, object.id, parents), description: object.description || '', facts: placeFacts(metadata, object.displayLabel), point: placePoint(metadata), groundCentre: placePoint(metadata) ? null : childrenCentre(store, children.links.map(link => link.childId)), picture, pictureCheckedAt: typeof wikidata?.pass === 'string' ? wikidata.pass : null,
    news,
  };
}

/** Country down to the nearest parent: admin links upward (at most four steps), then a town's placement (its county). */
function placeAncestors(store: Store, objectId: string, parents: Array<{ parentId: string; parentLabel: string; scheme: string; level: string | null; status?: string }>) {
  const chain: Array<{ objectId: string; label: string; level: string | null }> = [];
  const seen = new Set([objectId]);
  let next = parents.find(link => link.scheme === 'admin');
  for (let step = 0; next && step < 4 && !seen.has(next.parentId); step++) {
    seen.add(next.parentId);
    chain.unshift({ objectId: next.parentId, label: next.parentLabel, level: next.level });
    next = store.readWorldMemoryHierarchyLinks(next.parentId, { direction: 'parents', limit: 10 }).links.find((link: { scheme: string }) => link.scheme === 'admin');
  }
  const placement = parents.find(link => link.scheme === 'placement' && !seen.has(link.parentId));
  if (placement) chain.push({ objectId: placement.parentId, label: placement.parentLabel, level: placement.level });
  return chain;
}

const FEATURE: Record<string, string> = { PPLC: 'Capital of a country', PPLA: 'Seat of a first-level division', PPLA2: 'Seat of a second-level division', PPLA3: 'Seat of a third-level division',
  PPLA4: 'Seat of a fourth-level division', PPLG: 'Seat of government', PPL: 'Populated place', PPLX: 'Section of a populated place', PPLL: 'Populated locality', PPLS: 'Populated places' };
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;

/** Registry facts kept on a place record, each with its source; nothing estimated. */
export function placeFacts(metadata: Record<string, any>, label = '') {
  const facts: Array<{ key: string; label: string; value: string; source: string }> = [];
  const population = number(metadata.population);
  if (population !== null && population > 0) facts.push({ key: 'population', label: 'Population', value: population.toLocaleString('en-US'), source: 'GeoNames' });
  if (typeof metadata.featureCode === 'string' && FEATURE[metadata.featureCode]) facts.push({ key: 'feature', label: 'Kind of place', value: FEATURE[metadata.featureCode], source: 'GeoNames' });
  const naturalEarth = metadata.naturalEarth && typeof metadata.naturalEarth === 'object' ? metadata.naturalEarth : null;
  if (naturalEarth && typeof naturalEarth.type === 'string' && naturalEarth.type) facts.push({ key: 'type', label: 'Type', value: naturalEarth.type, source: 'Natural Earth' });
  const area = number(naturalEarth?.areaKm2);
  if (area !== null && area > 0) facts.push({ key: 'area', label: 'Area', value: `${Math.round(area).toLocaleString('en-US')} km²`, source: 'Natural Earth' });
  if (typeof metadata.asciiName === 'string' && metadata.asciiName && metadata.asciiName !== label) facts.push({ key: 'ascii', label: 'Plain-letter name', value: metadata.asciiName, source: 'GeoNames' });
  return facts;
}

/** The middle of the places under a place (at most 200 read), with how far the farthest lies from it: the ground for
 * the card picture of a place with no position of its own. Longitudes are averaged on the circle. */
export function childrenCentre(store: Pick<Store, 'getWorldMemoryObject'>, childIds: readonly string[]): WorldPlaceView['groundCentre'] {
  const points: Array<{ lat: number; lng: number }> = [];
  for (const id of childIds.slice(0, 200)) { const point = placePoint((store.getWorldMemoryObject(id)?.metadata || {}) as Record<string, any>); if (point) points.push(point); }
  if (!points.length) return null;
  const radians = Math.PI / 180, lat = points.reduce((sum, point) => sum + point.lat, 0) / points.length;
  const lng = Math.atan2(points.reduce((sum, point) => sum + Math.sin(point.lng * radians), 0), points.reduce((sum, point) => sum + Math.cos(point.lng * radians), 0)) / radians;
  const distance = (point: { lat: number; lng: number }) => { const a = Math.sin((point.lat - lat) * radians / 2) ** 2 + Math.cos(lat * radians) * Math.cos(point.lat * radians) * Math.sin((point.lng - lng) * radians / 2) ** 2; return 12_742 * Math.asin(Math.min(1, Math.sqrt(a))); };
  return { lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5, spreadKm: Math.round(Math.max(...points.map(distance)) * 10) / 10, places: points.length };
}

/** The point the map places a record at, with its source. */
export function placePoint(metadata: Record<string, any>): WorldPlaceView['point'] {
  const lat = number(metadata.lat), lng = number(metadata.lng);
  if (lat !== null && lng !== null) return { lat, lng, source: 'GeoNames' };
  const location = metadata.location && typeof metadata.location === 'object' ? metadata.location : null;
  if (location && number(location.lat) !== null && number(location.lng) !== null) return { lat: location.lat, lng: location.lng, source: String(location.source || 'Wikidata') };
  const label = metadata.naturalEarth?.labelPoint;
  if (label && number(label.lat) !== null && number(label.lng) !== null) return { lat: label.lat, lng: label.lng, source: 'Natural Earth label position' };
  return null;
}

/** The photo for a place card: the kept copy, or fetched once from Wikimedia Commons with its licence and author. */
/** `lookup`: one place's picture now when the pass has not reached it (undefined when lookups are off or fail). */
export type PlacePictureLookup = (geonamesId: string, signal?: AbortSignal) => Promise<PlaceAnswer | null | undefined>;
export async function readPlacePicture(store: Store, images: PlaceImageCache, objectId: string, signal?: AbortSignal, lookup?: PlacePictureLookup): Promise<WorldPlacePicture | null> {
  const object = store.getWorldMemoryObject(objectId);
  if (!object) return null;
  let wikidata = (object.metadata as Record<string, any> | undefined)?.wikidata;
  const geonames = typeof object.identifiers?.geonames === 'string' ? object.identifiers.geonames : '';
  if (!wikidata && lookup && geonames) {
    const found = await lookup(geonames, signal).catch(() => undefined);
    if (found !== undefined) wikidata = { qid: found?.qid || null, picture: found?.picture || null };
  }
  if (!wikidata) return { state: 'not_checked', reason: 'Pictures are looked up at a quiet moment after the places are kept.' };
  const picture = wikidata.picture;
  if (!picture || typeof picture.file !== 'string') return { state: 'none', reason: wikidata.qid ? 'Wikidata has no usable photo of this place.' : 'This place has no Wikidata item.' };
  const result = await images.ensure(picture.file, signal);
  if (result.state !== 'ready') return { state: 'failed', reason: result.reason };
  const { meta } = result;
  return { state: 'ready', src: `/api/world-map/places/picture-file/${meta.key}`, width: meta.width, height: meta.height, property: String(picture.property), collage: Boolean(picture.collage), file: meta.file,
    credit: { artist: meta.artist, licence: meta.licence, licenceUrl: meta.licenceUrl, pageUrl: meta.pageUrl, attributionRequired: meta.attributionRequired } };
}

export function registerWorldPlaceRoutes(app: Express, deps: { read: RequestHandler; store: () => Store; images?: () => PlaceImageCache; lookup?: PlacePictureLookup; receiveRefusal?: () => string | null }) {
  // These routes are World Map's reads of Unified Memory beyond search (F-257). The operator's "Read from Memory" switch
  // for World Map stops them, with the same reason and status as the adapter's related read.
  const refused = deps.receiveRefusal || (() => serverReceiveRefusal('world-map'));
  const readingOff: RequestHandler = (_req, res, next) => {
    const reason = refused();
    if (reason) return void res.status(409).json({ error: reason, adapter: { featureId: 'world-map', direction: 'receive' } });
    next();
  };
  /** A place record's photo (JSON: where to load it, its licence and author). The first view fetches it (about 1 s). */
  app.get('/api/world-map/places/picture/:objectId', deps.read, readingOff, async (req, res) => {
    if (/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) return void res.status(403).json({ error: 'Place reads require the local operator.' });
    const objectId = String(req.params.objectId || '');
    if (!deps.images || !/^[A-Za-z0-9_:.-]{4,160}$/.test(objectId)) return void res.status(400).json({ error: 'A Unified Memory record ID is required.' });
    try {
      // The fetch is shared by every viewer of the same file and finishes even if this viewer leaves (the next view is
      // then instant), so it is bounded by time, not by this request.
      const picture = await readPlacePicture(deps.store(), deps.images(), objectId, AbortSignal.timeout(20_000), deps.lookup);
      if (!picture) return void res.status(404).json({ error: 'This place is not in Unified Memory.' });
      res.setHeader('Cache-Control', picture.state === 'ready' ? 'private, max-age=600' : 'no-store');
      res.json(picture);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Picture read failed.' });
    }
  });
  /** The kept photo's bytes, by the key the picture route gives. Immutable: a new file gets a new key. */
  app.get('/api/world-map/places/picture-file/:key', deps.read, readingOff, (req, res) => {
    const kept = deps.images?.().bytesPath(String(req.params.key || ''));
    if (!kept) return void res.status(404).end();
    res.setHeader('Content-Type', kept.mime);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.sendFile(kept.path);
  });
  /** Any place record (country, state, county, city) by its Unified Memory ID. */
  app.get('/api/world-map/places/record/:objectId', deps.read, readingOff, (req, res) => {
    if (/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) return void res.status(403).json({ error: 'Place reads require the local operator.' });
    const objectId = String(req.params.objectId || '');
    if (!/^[A-Za-z0-9_:.-]{4,160}$/.test(objectId)) return void res.status(400).json({ error: "A Unified Memory record ID is required." });
    try {
      const view = readWorldPlace(deps.store(), objectId);
      if (!view) return void res.status(404).json({ error: 'This place is not in Unified Memory yet.', state: 'not_in_memory' });
      res.json(view);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Place read failed.' });
    }
  });
  /** A country by its World Bank or ISO 3166-1 alpha-3 code, as the World Bank layer names it. */
  app.get('/api/world-map/places/country/:code', deps.read, readingOff, (req, res) => {
    // Like the hierarchy routes, this reads linked labels without per-key read policy: local operator only.
    if (/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) return void res.status(403).json({ error: 'Place reads require the local operator.' });
    const code = String(req.params.code || '').toUpperCase();
    if (!/^[A-Z0-9]{3}$/.test(code)) return void res.status(400).json({ error: 'A three-letter country code is required.' });
    try {
      const view = readWorldPlace(deps.store(), memoryObjectIdForKey(countryRecordKey(code)));
      if (!view) return void res.status(404).json({ error: 'This country is not in Unified Memory yet.', state: 'not_in_memory' });
      res.json(view);
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Place read failed.' });
    }
  });
}
