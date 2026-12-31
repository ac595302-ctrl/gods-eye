import { countryArea } from '../../../world-map/server/sourceArea';
import { createHash } from 'node:crypto';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import type { WorldMemoryObject, WorldMemoryPolicyEnvelope, WorldMemoryPromotionObjectInput, WorldMemorySource } from '../../../../types/worldMemory';
import { sourcePolicyExpiry } from '../../../../platform/memory/adapter/sourcePolicy';
import { RADIO_SCHEMA, radioDisplayName, type RadioStation } from '../../shared/radio';
import { stationListedPlace } from '../../../world-map/runtime/geographic-data/mediaPlaces';

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);

/** What a reader (or Codex) needs without playing the station: what it is, where the directory lists it, and its tags. */
export function radioStationDescription(station: RadioStation) {
  const where = [station.country, station.countryCode && station.country ? '' : station.countryCode].filter(Boolean).join(' ');
  const parts = [`Internet radio station listed in the Radio Browser directory${where ? ` for ${where}` : ''}${station.language ? `, in ${station.language}` : ''}.`];
  if (station.tags.length) parts.push(`Directory tags: ${station.tags.slice(0, 12).join(', ')}.`);
  if (station.place) parts.push(`The directory lists the station at ${station.place.lat.toFixed(3)}, ${station.place.lng.toFixed(3)}: where the station is, not where its news happens.`);
  if (station.homepage) parts.push(`Homepage: ${station.homepage}`);
  return parts.join('\n').slice(0, 2000);
}

/** Radio stations into Unified Memory (owner, 17 Dec 2026: Watch, Radio and Social belong on the map with their places,
 * and "unified memory would take care of this data"). Stations the operator was shown are kept: one public source per
 * set (at most one a day for the same set), one canonical record per station (`radio:radio-browser:{uuid}`, revised in
 * place). The directory's location is kept as `stationPlace`, labelled as the station's listed location; it is never an
 * event place. Streams are not recorded or stored. */
export function retainRadioStations(memory: IntelRuntimeStore, stations: RadioStation[], knownAt = new Date().toISOString()) {
  const ids = new Map<string, string>();
  if (!stations.length) return ids;
  if (!Number.isFinite(Date.parse(knownAt))) throw Error('Radio observation time is invalid.');
  const day = knownAt.slice(0, 10);
  const hash = digest([stations.map((station) => station.id).sort(), day]);
  const ingress = memory.ingestWorldMemoryEnvelopeV2({
    schemaVersion: 2, idempotencyKey: `global-feed-radio:${hash}`, producerId: 'global-feed-radio-intake', originClass: 'raw_observation',
    packet: { id: `global-feed-radio:${hash}`, title: 'Radio stations', sourceApp: 'global-feed', sourceKind: 'feed_item', scopeKey: 'global-feed',
      sensitivity: 'public', text: `Internet radio stations shown in God's Eye, from the Radio Browser directory. Locations are the directory's listing of each station.\n\n${stations.map((station) => `${station.name} · ${station.country || station.countryCode || 'country not listed'}${station.place ? ` · listed at ${station.place.lat.toFixed(3)}, ${station.place.lng.toFixed(3)}` : ''}`).join('\n')}`,
      tags: ['global-feed', 'radio'], labels: ['Radio station', 'Source observation'],
      metadata: { schemaVersion: 1, basis: 'radio_directory', keys: stations.map((station) => station.id), provenance: { source: 'Radio Browser directory', licence: 'directory-terms' } },
      policy: { retention: 'indefinite', exportPolicy: 'allowed', modelProcessing: 'allowed', piiClassification: 'none', allowedApplications: ['global-feed', 'world-map'] } },
  }, { clientSubmission: false });
  const sourceId = ingress.receipt.sourceId || ingress.receipt.sourceIds[0];
  if (!sourceId) throw Error('Radio stations did not receive a Memory source receipt.');
  const objects: WorldMemoryPromotionObjectInput[] = stations.map((station) => {
    const stationPlace = stationListedPlace(station);
    const sourceArea = countryArea(station.country, 'station-country', station.countryCode);
    return { clientRef: 'station:' + station.id, object: {
      canonicalKey: `radio:radio-browser:${station.id}`, kind: 'entity', subtype: 'radio_station',
      displayLabel: station.name.slice(0, 220), description: radioStationDescription(station),
      identifiers: { radioBrowserId: station.id }, epistemicClass: 'source_observation', sensitivity: 'public',
      metadata: { sourceApp: 'global-feed', originSourceId: sourceId, platform: 'radio-browser', url: station.homepage, tags: station.tags.slice(0, 24),
        country: station.country, countryCode: station.countryCode, language: station.language, codec: station.codec, bitrate: station.bitrate, hls: station.hls === true,
        knownAt, ...(sourceArea ? { sourceArea } : {}), ...(stationPlace ? { stationPlace } : {}), provenance: { source: 'Radio Browser directory', licence: 'directory-terms' } } } };
  });
  const promoted = memory.commitWorldMemoryPromotionBatch({ producerId: 'global-feed-radio-project', originSourceId: sourceId, idempotencyKey: `global-feed-radio-project:${hash}:${digest(knownAt).slice(0, 12)}`, objects, relations: [] }, { clientSubmission: false });
  for (const entry of promoted.objects) if (entry.clientRef.startsWith('station:')) ids.set(entry.clientRef.slice(8), entry.object.id);
  return ids;
}

type RadioMemoryDetail = { object: WorldMemoryObject; selectedSource: string | null; selectedSourceRecord: WorldMemorySource | null;
  sources: Array<{ source: WorldMemorySource }>; sourceHasMore: boolean };
export type RadioMemoryReads = {
  /** One indexed, bounded page of radio station objects, without relations or total. */
  catalog(signal: AbortSignal): Promise<WorldMemoryObject[]>;
  /** Exact object and origin source in the same canonical read snapshot. */
  record(id: string, sourceId: string, signal: AbortSignal): Promise<RadioMemoryDetail | null>;
};

const safeText = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const safeHomepage = (value: unknown) => {
  const text = safeText(value, 800);
  try { return /^https?:$/.test(new URL(text).protocol) ? text : ''; } catch { return ''; }
};
const RADIO_ID = /^[0-9a-f-]{36}$/i;
const MAX_RECOVERED = 24;

function mayReuseRadioSource(source: WorldMemorySource, now: number) {
  if (source.deletedAt || source.sensitivity !== 'public' || source.quarantineStatus !== 'clear') return false;
  const policy = source.metadata.policyEnvelope as WorldMemoryPolicyEnvelope | undefined;
  if (!policy || policy.version !== 1 || policy.approvedBy !== 'server_policy_v1' || policy.sensitivity !== 'public'
    || !Number.isFinite(Date.parse(policy.approvedAt)) || !['indefinite', '1_year', '30_days'].includes(policy.retention)
    || !Array.isArray(policy.allowedApplications) || !policy.allowedApplications.includes('global-feed')
    || !(policy.allowedApplications.includes('world-map') || (policy.allowedApplications.length === 1 && policy.allowedApplications[0] === source.sourceApp))
    || (policy.expiresAt != null && !Number.isFinite(Date.parse(policy.expiresAt)))) return false;
  const expiry = sourcePolicyExpiry(policy);
  return !expiry || Date.parse(expiry) > now;
}

/** Rebuild the default news list from approved Memory observations. No provider list or stale source may authorize a
 * record: exact-source inspection rechecks its current revision, membership, withdrawal and grant. Legacy radio
 * records contain no stream or logo URL, so Play must ask the directory and artwork must come from its checked cache. */
export async function readRetainedRadioStations(reads: RadioMemoryReads, signal: AbortSignal, now = Date.now()): Promise<RadioStation[]> {
  const candidates = (await reads.catalog(signal)).filter(object => {
    const m = object.metadata || {}, id = safeText(object.identifiers?.radioBrowserId, 64);
    return object.kind === 'entity' && object.subtype === 'radio_station' && object.sensitivity === 'public'
      && !object.deletedAt && object.quarantineStatus === 'clear' && ['unreviewed', 'verified'].includes(object.reviewStatus)
      && m.sourceApp === 'global-feed' && m.platform === 'radio-browser' && m.privateTurn !== true
      && RADIO_ID.test(id) && object.canonicalKey === `radio:radio-browser:${id}`
      && Array.isArray(m.tags) && m.tags.some(tag => typeof tag === 'string' && tag.trim().toLowerCase() === 'news')
      && typeof m.originSourceId === 'string' && m.originSourceId.length <= 180
      && typeof m.knownAt === 'string' && Number.isFinite(Date.parse(m.knownAt)) && Date.parse(m.knownAt) <= now;
  }).slice(0, MAX_RECOVERED);
  const recoverOne = async (object: WorldMemoryObject): Promise<RadioStation | null> => {
    signal.throwIfAborted();
    const m = object.metadata, sourceId = m.originSourceId as string;
    // A missing, withdrawn or changed exact source is not replaced by another source for the same station.
    const detail = await reads.record(object.id, sourceId, signal).catch(() => null);
    const source = detail?.selectedSourceRecord;
    if (!detail || detail.object.revision !== object.revision || detail.object.metadata.originSourceId !== sourceId
      || detail.selectedSource !== sourceId || !source || source.id !== sourceId || source.deletedAt
      || source.sourceApp !== 'global-feed' || source.sourceKind !== 'feed_item' || !mayReuseRadioSource(source, now)
      // A changed source's policy may narrow the record. Never silently ignore the next page of receipts.
      || detail.sourceHasMore || !detail.sources.length || detail.sources.some(row => !mayReuseRadioSource(row.source, now))) return null;
    const id = safeText(object.identifiers.radioBrowserId, 64), name = safeText(object.displayLabel, 220);
    const homepage = safeHomepage(m.url), country = safeText(m.country, 60), countryCode = safeText(m.countryCode, 4);
    const rawPlace = m.stationPlace as { basis?: unknown; eventLocation?: unknown; lat?: unknown; lng?: unknown } | undefined;
    const place = rawPlace?.basis === 'directory_listed_station_location' && rawPlace.eventLocation === false
      && typeof rawPlace.lat === 'number' && Number.isFinite(rawPlace.lat) && Math.abs(rawPlace.lat) <= 90
      && typeof rawPlace.lng === 'number' && Number.isFinite(rawPlace.lng) && Math.abs(rawPlace.lng) <= 180
      && (rawPlace.lat !== 0 || rawPlace.lng !== 0) ? { lat: rawPlace.lat, lng: rawPlace.lng } : undefined;
    const station: RadioStation = {
      schema: RADIO_SCHEMA, id, name, stream: '', homepage, favicon: '',
      tags: (m.tags as unknown[]).filter((tag): tag is string => typeof tag === 'string').map(tag => tag.trim().slice(0, 80)).filter(Boolean).slice(0, 5),
      country, countryCode, language: safeText(m.language, 60), codec: safeText(m.codec, 32),
      bitrate: typeof m.bitrate === 'number' && Number.isFinite(m.bitrate) ? Math.max(0, m.bitrate) : 0,
      ...(m.hls === true ? { hls: true } : {}), ...(place ? { place } : {}),
      ...(countryArea(country, 'station-country', countryCode) ? { sourceArea: countryArea(country, 'station-country', countryCode) } : {}),
      retained: { knownAt: m.knownAt as string, directory: 'checking', recordId: object.id },
    };
    return name && radioDisplayName(station).basis !== 'none' ? station : null;
  };
  // Keep other read-worker consumers responsive while the feed opens. Each worker stops as soon as its owner aborts.
  const results: Array<RadioStation | null> = Array(candidates.length).fill(null);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, async () => {
    while (next < candidates.length) {
      signal.throwIfAborted();
      const index = next++;
      results[index] = await recoverOne(candidates[index]);
    }
  }));
  signal.throwIfAborted();
  return results.filter((item): item is RadioStation => item !== null);
}
