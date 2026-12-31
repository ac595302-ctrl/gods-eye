import fs from 'node:fs';
import path from 'node:path';
import type { WorldMemoryPromotionObjectInput, WorldMemoryPromotionRelationInput } from '../../../../types/worldMemory';
import { canonicalObjectId } from '../../../../platform/memory/server/identity/canonicalObjectId';
import { commitDatasetBatch, datasetRevision, datasetRevisionObject, fmt, ingestDatasetSource } from './datasetRecords';
import type { WorldDatasetSpec } from './catalog';
import type { DatasetManifest, FetchUrl } from './datasetStore';

/** Submarine cables and landing stations (owner, 28 Nov 2026: cable flow on World Map, tied into Unified Memory). The
 * publisher's three files give every cable's route and every landing station; each cable's details (owners, length,
 * ready-for-service year, landing list) come from one small file per cable, read politely and kept beside the revision
 * (`cable-details.json`) so a stopped run resumes. In Memory: one `submarine_cable` entity per cable and one
 * `cable_landing_point` location per station, joined by `lands_at`, under the dataset-revision record. Owners stay as
 * the publisher wrote them on the cable record: a name is not an identity, so no organisation record is made from it. */

export type CableDetail = { name?: string; length?: string | null; owners?: string | null; suppliers?: string | null; rfs?: string | null; rfs_year?: number | null; is_planned?: boolean | null; url?: string | null;
  landing_points?: Array<{ id: string; name?: string; country?: string | null; is_tbd?: boolean | null }> };
export type Cable = { id: string; name: string; color: string; lengthKm: number | null; lengthText: string | null; rfsYear: number | null; rfs: string | null; planned: boolean | null;
  owners: string | null; suppliers: string | null; url: string | null; landingIds: string[]; parts: number[][]; objectId: string };
export type Landing = { id: string; name: string; country: string | null; lat: number; lng: number; cableIds: string[]; objectId: string };
export type CableSet = { revision: string; cables: Cable[]; landings: Landing[]; details: { read: number; total: number } };

export const CABLE_KEY = (id: string) => `submarine-cable:${id}`;
export const LANDING_KEY = (id: string) => `submarine-cable-landing:${id}`;
export const CABLE_DETAILS_FILE = 'cable-details.json';
const DETAIL_URL = (id: string) => `https://www.submarinecablemap.com/api/v3/cable/${encodeURIComponent(id)}.json`;
const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,120}$/;

/** "45,000 km" -> 45000; anything else (n.a., ranges) stays missing. */
export function cableLengthKm(text: string | null | undefined) {
  const match = /^\s*([\d,]+(?:\.\d+)?)\s*km\s*$/i.exec(String(text || ''));
  return match ? Number(match[1].replace(/,/g, '')) : null;
}

const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));
export function readCableDetails(directory: string): Record<string, CableDetail> {
  try { const parsed = readJson(path.join(directory, CABLE_DETAILS_FILE)); return parsed && typeof parsed === 'object' && parsed.details ? parsed.details : {}; } catch { return {}; }
}

/** Reads one revision's files (and whatever details are kept) into cables and landings. */
export function readCableSet(directory: string, revision: string): CableSet {
  const geo = readJson(path.join(directory, 'cable-geo.json')), points = readJson(path.join(directory, 'landing-point-geo.json')), all = readJson(path.join(directory, 'all.json'));
  const details = readCableDetails(directory), names = new Map<string, string>((Array.isArray(all) ? all : []).map((entry: any) => [String(entry.id), String(entry.name)]));
  const byId = new Map<string, Cable>();
  for (const feature of geo.features || []) {
    const id = String(feature?.properties?.id || ''); if (!SAFE_ID.test(id)) continue;
    const lines = feature.geometry?.type === 'MultiLineString' ? feature.geometry.coordinates : feature.geometry?.type === 'LineString' ? [feature.geometry.coordinates] : [];
    const parts = lines.map((line: number[][]) => line.flatMap(point => [Math.round(point[0] * 1e4) / 1e4, Math.round(point[1] * 1e4) / 1e4])).filter((part: number[]) => part.length >= 4);
    const held = byId.get(id);
    if (held) { held.parts.push(...parts); continue; }
    const detail = details[id] || {};
    byId.set(id, { id, name: String(detail.name || names.get(id) || feature.properties.name || id), color: /^#[0-9a-f]{6}$/i.test(feature.properties.color) ? feature.properties.color : '#9fb6c8',
      lengthKm: cableLengthKm(detail.length), lengthText: detail.length || null, rfsYear: Number.isInteger(detail.rfs_year) ? Number(detail.rfs_year) : null, rfs: detail.rfs || null,
      planned: typeof detail.is_planned === 'boolean' ? detail.is_planned : null, owners: detail.owners || null, suppliers: detail.suppliers || null,
      url: detail.url && /^https?:\/\//i.test(detail.url) ? detail.url : null, landingIds: (detail.landing_points || []).map(point => String(point.id)).filter(value => SAFE_ID.test(value)),
      parts, objectId: canonicalObjectId(CABLE_KEY(id)) });
  }
  const landings = new Map<string, Landing>();
  const countries = new Map<string, string>();
  for (const detail of Object.values(details)) for (const point of detail.landing_points || []) if (point.country) countries.set(String(point.id), String(point.country));
  for (const feature of points.features || []) {
    const id = String(feature?.properties?.id || ''), coords = feature.geometry?.coordinates;
    if (!SAFE_ID.test(id) || !Array.isArray(coords) || !Number.isFinite(coords[0]) || !Number.isFinite(coords[1])) continue;
    landings.set(id, { id, name: String(feature.properties.name || id), country: countries.get(id) || null, lat: Math.round(coords[1] * 1e5) / 1e5, lng: Math.round(coords[0] * 1e5) / 1e5, cableIds: [], objectId: canonicalObjectId(LANDING_KEY(id)) });
  }
  for (const cable of byId.values()) for (const id of cable.landingIds) landings.get(id)?.cableIds.push(cable.id);
  return { revision, cables: [...byId.values()].sort((a, b) => a.name.localeCompare(b.name)), landings: [...landings.values()], details: { read: Object.keys(details).length, total: byId.size } };
}

/** Reads the details still missing, two at a time with a pause between, keeping progress after every few. Stops on a
 * refusal (429/403) and reports it, so the next pass resumes instead of pressing the publisher. */
export async function fetchCableDetails(directory: string, fetchUrl: FetchUrl, signal: AbortSignal, pause: () => Promise<void>) {
  const all = readJson(path.join(directory, 'all.json'));
  const ids = (Array.isArray(all) ? all : []).map((entry: any) => String(entry.id)).filter(id => SAFE_ID.test(id));
  const details = readCableDetails(directory), missing = ids.filter(id => !details[id]);
  const save = () => { const file = path.join(directory, CABLE_DETAILS_FILE); fs.writeFileSync(file + '.tmp', JSON.stringify({ contract: 'submarine-cable-details-v1', details })); fs.renameSync(file + '.tmp', file); };
  let refused: string | null = null, failed = 0, since = 0;
  for (let index = 0; index < missing.length && !signal.aborted && !refused; index += 2) {
    await pause();
    await Promise.all(missing.slice(index, index + 2).map(async id => {
      try {
        const response = await fetchUrl(DETAIL_URL(id), { headers: { 'User-Agent': 'GodsEye/1.0 dataset intake', Accept: 'application/json' } }, { timeoutMs: 20_000, signal });
        if (response.status === 429 || response.status === 403) { refused = `HTTP ${response.status}`; void response.body?.cancel().catch(() => undefined); return; }
        if (!response.ok) { failed++; void response.body?.cancel().catch(() => undefined); return; }
        const text = await response.text();
        if (text.length > 400_000) { failed++; return; }
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && String(parsed.id) === id) { details[id] = { name: parsed.name, length: parsed.length, owners: parsed.owners, suppliers: parsed.suppliers, rfs: parsed.rfs, rfs_year: parsed.rfs_year, is_planned: parsed.is_planned, url: parsed.url,
          landing_points: Array.isArray(parsed.landing_points) ? parsed.landing_points.map((point: any) => ({ id: String(point.id), name: point.name, country: point.country, is_tbd: point.is_tbd })) : [] }; since++; }
        else failed++;
      } catch { if (!signal.aborted) failed++; }
    }));
    if (since >= 20) { save(); since = 0; }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  if (since) save();
  const read = Object.keys(details).length;
  return { read, total: ids.length, failed, refused, complete: read >= ids.length - failed && !refused && read > 0 && read >= ids.length * 0.98 };
}

type Store = Parameters<typeof commitDatasetBatch>[0];

/** Writes the revision to Memory once its details are (nearly) all read. Idempotent per revision and slice. */
export async function retainCableRevision(store: Store, input: { spec: WorldDatasetSpec; manifest: DatasetManifest; directory: string; fetchUrl?: FetchUrl }, signal: AbortSignal, pause: () => Promise<void>) {
  const { spec, manifest, directory } = input;
  const revision = datasetRevision(store, spec, manifest);
  if (revision.withdrawn) return { status: 'withdrawn', datasetKey: revision.key };
  if (revision.complete) return { status: 'kept', replayed: true, datasetObjectId: revision.kept!.id };
  if (input.fetchUrl) {
    const details = await fetchCableDetails(directory, input.fetchUrl, signal, pause);
    if (!details.complete) return { status: 'stopped', reason: details.refused ? `The publisher refused further reads (${details.refused}); resuming on the next pass.` : 'Cable details are still being read.', details };
  }
  const set = readCableSet(directory, manifest.revision);
  const sourceId = ingestDatasetSource(store, spec, manifest, `${fmt(set.cables.length)} cables and ${fmt(set.landings.length)} landing stations; details read for ${fmt(set.details.read)} cables.`);
  const coverage = { cables: set.cables.length, landings: set.landings.length, detailsRead: set.details.read, planned: set.cables.filter(cable => cable.planned).length };
  const record = (complete: boolean) => datasetRevisionObject(spec, manifest, sourceId, { complete, coverage,
    description: `${spec.title}, revision ${manifest.revision}: ${fmt(coverage.cables)} cables (${fmt(coverage.planned)} planned) and ${fmt(coverage.landings)} landing stations. ${spec.gives}`,
    geography: { precision: 'route and point', placement: 'publisher coordinates' } });
  const first = commitDatasetBatch(store, spec, manifest, sourceId, 'dataset-open', [record(false)], []);
  const datasetObjectId = first.objects.find(entry => entry.clientRef === 'dataset')?.object.id;
  if (!datasetObjectId) throw Error(`${spec.title} revision record was not admitted.`);
  const common = { sourceApp: 'world-map', originSourceId: sourceId, datasetId: spec.id, revision: manifest.revision, attribution: spec.attribution };
  for (let index = 0; index < set.landings.length; index += 200) {
    if (signal.aborted) return { status: 'stopped', reason: 'Stopped while writing landing stations.' };
    await pause();
    const slice = set.landings.slice(index, index + 200);
    const objects: WorldMemoryPromotionObjectInput[] = slice.map(landing => ({ clientRef: 'landing:' + landing.id, object: { canonicalKey: LANDING_KEY(landing.id), kind: 'location', subtype: 'cable_landing_point',
      displayLabel: landing.name.slice(0, 220), description: `Submarine cable landing station${landing.country ? ' in ' + landing.country : ''}; ${landing.cableIds.length} listed cable${landing.cableIds.length === 1 ? '' : 's'} land here (${spec.attribution}).`,
      sensitivity: 'public', epistemicClass: 'source_observation', identifiers: { submarineCableLanding: landing.id },
      metadata: { ...common, latitude: landing.lat, longitude: landing.lng, country: landing.country, cableIds: landing.cableIds.slice(0, 200) } } as WorldMemoryPromotionObjectInput['object'] }));
    commitDatasetBatch(store, spec, manifest, sourceId, `landings:${slice[0].id}:${slice.length}`, objects, []);
  }
  const landingIds = new Set(set.landings.map(landing => landing.id));
  for (let index = 0; index < set.cables.length; index += 40) {
    if (signal.aborted) return { status: 'stopped', reason: 'Stopped while writing cables.' };
    await pause();
    const slice = set.cables.slice(index, index + 40);
    const objects: WorldMemoryPromotionObjectInput[] = slice.map(cable => ({ clientRef: 'cable:' + cable.id, object: { canonicalKey: CABLE_KEY(cable.id), kind: 'entity', subtype: 'submarine_cable',
      displayLabel: cable.name.slice(0, 220),
      description: [`Submarine cable${cable.lengthText ? ', ' + cable.lengthText : ''}${cable.rfs ? ', ready for service ' + cable.rfs : ''}${cable.planned ? ' (planned)' : ''}.`,
        cable.owners ? `Owners as listed by the publisher: ${cable.owners}.` : 'Owners not listed.', `${cable.landingIds.length} landing station${cable.landingIds.length === 1 ? '' : 's'}.`].join(' '),
      sensitivity: 'public', epistemicClass: 'source_observation', identifiers: { submarineCable: cable.id },
      metadata: { ...common, lengthKm: cable.lengthKm, lengthText: cable.lengthText, readyForService: cable.rfs, readyForServiceYear: cable.rfsYear, planned: cable.planned, ownersAsListed: cable.owners,
        suppliersAsListed: cable.suppliers, website: cable.url, landingCount: cable.landingIds.length, routeParts: cable.parts.length } } as WorldMemoryPromotionObjectInput['object'] }));
    const relations: WorldMemoryPromotionRelationInput[] = slice.flatMap(cable => cable.landingIds.filter(id => landingIds.has(id)).map(id => ({ clientRef: `lands:${cable.id}:${id}`, sourceRef: 'cable:' + cable.id,
      targetRef: canonicalObjectId(LANDING_KEY(id)), relation: { relationType: 'lands_at', description: `${cable.name} lands at ${set.landings.find(landing => landing.id === id)?.name || id} (${spec.attribution}).`,
        evidence: [{ text: `The publisher lists this landing station for ${cable.name}.` }], metadata: { sourceApp: 'world-map', basis: 'source_listing', datasetId: spec.id, revision: manifest.revision } } })));
    commitDatasetBatch(store, spec, manifest, sourceId, `cables:${slice[0].id}:${slice.length}`, objects, relations);
  }
  await pause();
  commitDatasetBatch(store, spec, manifest, sourceId, 'dataset-complete', [record(true)], []);
  return { status: 'kept', sourceId, datasetObjectId, ...coverage };
}
