import { createHash } from 'node:crypto';
import { readInternationalAirspace } from './internationalAirspace';
import { readSeaRestrictions } from './seaRestrictions';
import { attachFirBoundaries } from './firBoundaries';
import { mapActivityRecord, type ActivityKind, type ActivityObservation, type MapActivityRecord } from '../../contracts/worldActivity';
import { readEurostatMaritimeWithOriginal } from '../maritime/eurostat';
import { readSingaporeMaritimeWithOriginal } from '../maritime/singapore';
import type { ProxiedFeedCache, ProxiedFeedPolicy } from '../proxiedFeedCache';

const MINUTE = 60_000;
export const BALTIC_POLICY: ProxiedFeedPolicy = {
  host: 'meri.digitraffic.fi', label: 'Fintraffic AIS', minIntervalMs: 5 * MINUTE, maxPer24h: 48,
  maxStaleMs: 30 * MINUTE, basis: 'One shared on-demand observation per five-minute window, with a daily local cap.',
};
const DIGITRAFFIC = 'https://meri.digitraffic.fi/api/ais/v1/locations';
const ADSB = 'https://api.adsb.lol/v2/mil';
const CHOKEPOINTS = 'https://www.eia.gov/international/content/analysis/special_topics/World_Oil_Transit_Chokepoints/';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

export type ActivityCapture = { record: MapActivityRecord; originalBody: string; stale: boolean };
const capture = (originalBody: string, source: Omit<MapActivityRecord, 'version' | 'digest'>, stale = false): ActivityCapture => ({
  originalBody, record: mapActivityRecord.parse({ ...source, version: 1, digest: hash(originalBody) }), stale,
});

// Table 1, EIA, World Oil Transit Chokepoints, 3 March 2026. The numbers are
// published estimates, not a live pipeline or tanker feed. Coordinates below
// are camera framing choices only; no sample or position is inferred from them.
export function passageCapture(readAt: string) {
  const rows = [
    { name: 'Strait of Malacca', lat: 3.1, lng: 100.9, areaKm: 1140, flows: [22.8,22.1,23.0,24.0,22.5,23.2] },
    { name: 'Strait of Hormuz', lat: 26.55, lng: 56.36, areaKm: 500, flows: [19.2,19.7,21.9,21.8,20.7,20.9] },
    { name: 'Suez Canal and SUMED pipeline', lat: 30.4, lng: 32.34, areaKm: 560, flows: [5.4,5.2,7.3,8.8,4.8,4.9],
      note: 'The series combines canal and pipeline flows.' },
    { name: 'Bab el-Mandeb', lat: 12.59, lng: 43.35, areaKm: 480, flows: [5.7,6.0,8.0,9.3,4.1,4.2] },
    { name: 'Danish Straits', lat: 55.5, lng: 11.2, areaKm: 560, flows: [3.1,3.1,4.2,5.0,4.9,4.9],
      note: 'Excludes the Kiel Canal.' },
    { name: 'Turkish Straits · Dardanelles', lat: 40.2, lng: 26.4, areaKm: 350, flows: [3.2,3.3,3.2,3.5,3.6,3.7] },
    { name: 'Panama Canal', lat: 9.1, lng: -79.7, areaKm: 320, flows: [1.7,1.8,2.2,2.2,2.0,2.3],
      note: 'EIA uses fiscal years beginning in October for Panama.' },
    { name: 'Cape of Good Hope', lat: -34.4, lng: 18.48, areaKm: 770, flows: [7.9,7.2,6.1,6.2,9.3,9.1] },
  ];
  const original = JSON.stringify({ url: CHOKEPOINTS, table: 1, edition: '2026-03-03', unit: 'million barrels/day',
    periods: ['2020','2021','2022','2023','2024','1H25'], rows: rows.map(({name, flows}) => [name, ...flows]) });
  return capture(original, {
    readAt, name: 'World oil routes', source: CHOKEPOINTS, terms: 'https://www.eia.gov/about/copyrights_reuse.php',
    credit: 'U.S. Energy Information Administration · World Oil Transit Chokepoints, table 1 · 3 March 2026',
    coverage: 'Historical oil flows, 2020 to the first half of 2025. The same cargo may cross several routes.',
    method: 'EIA estimates in million barrels per day. Camera centres are illustrative. No present traffic, closures or waiting times can be inferred.',
    snapshot: { kind: 'passages', data: rows },
  });
}

const nav: Record<number, string> = { 0: 'Under way', 1: 'Anchored', 2: 'Not under command', 3: 'Restricted mobility',
  4: 'Constrained by draught', 5: 'Moored', 6: 'Aground', 7: 'Fishing', 8: 'Sailing' };
// ADS-B emitter category, not a classification of the aircraft's mission.
const category: Record<string, string> = { A1: 'Light', A2: 'Small', A3: 'Large', A4: 'High wake', A5: 'Heavy', A6: 'High performance',
  A7: 'Rotorcraft', B1: 'Glider', B2: 'Lighter than air', B4: 'Ultralight', B6: 'Uncrewed', B7: 'Space vehicle' };
const numeric = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const groupNav = (n: unknown) => numeric(n) ? nav[n] || 'Other or unknown' : 'Other or unknown';
function observed(id: string, lat: unknown, lng: unknown, time: number, group: string, speed: unknown,
  course: unknown, maxSpeed: number): ActivityObservation | null {
  if (!numeric(lat) || !numeric(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || lat === 0 && lng === 0 || !numeric(time)) return null;
  return { id, lat, lng, seenAt: new Date(time).toISOString(), group,
    knots: numeric(speed) && speed >= 0 && speed < maxSpeed ? speed : null,
    course: numeric(course) && course >= 0 && course < 360 ? course : null };
}
export function observationCapture(kind: 'baltic' | 'air', body: string, fetchedAt: number, stale = false) {
  const value = JSON.parse(body);
  const sea = kind === 'baltic';
  const measurements: unknown[] = sea && value?.type === 'FeatureCollection' ? value.features : !sea ? value?.ac : null;
  // Fintraffic gives ISO dataUpdatedTime, individual reports give UTC ms. Recent ADSB.lol
  // responses use epoch milliseconds. Older endpoints supplied seconds. seen_pos is in seconds.
  const stamp = sea ? Date.parse(value?.dataUpdatedTime) :
    numeric(value?.now) ? (value.now >= 1e12 ? value.now : value.now * 1000) : NaN;
  if (!Array.isArray(measurements) || measurements.length > 12_000 || !numeric(stamp) ||
      stamp < fetchedAt - 60 * MINUTE || stamp > fetchedAt + 2 * MINUTE) throw Error('The source did not supply a recent observation time.');
  const byId = new Map<string, ActivityObservation>();
  const recent = (time: number) => numeric(time) && time >= stamp - 15 * MINUTE && time <= stamp + 30_000;
  for (const candidate of measurements) {
    if (!candidate || typeof candidate !== 'object') continue;
    const raw = candidate as Record<string, any>;
    let row: ActivityObservation | null;
    if (sea) {
      const data = raw.properties, point = raw.geometry;
      if (point?.type !== 'Point' || !Array.isArray(point.coordinates) || !Number.isInteger(data?.mmsi) ||
          // Ship-station MMSIs only. Discard coastal stations, buoys, groups and rescue devices.
          data.mmsi < 200000000 || data.mmsi >= 800000000 || !recent(data.timestampExternal)) continue;
      row = observed(String(data.mmsi).padStart(9, '0'), point.coordinates[1], point.coordinates[0], data.timestampExternal,
        groupNav(data.navStat), data.sog, data.cog, 102.3);
    } else {
      if (typeof raw.hex !== 'string' || !/^~?[a-f0-9]{6}$/i.test(raw.hex) || !numeric(raw.seen_pos) || raw.seen_pos < 0) continue;
      if (!recent(stamp - raw.seen_pos * 1000)) continue;
      const label = typeof raw.category === 'string' && Object.hasOwn(category, raw.category) ? category[raw.category] : 'Unclassified';
      row = observed(raw.hex.toLowerCase(), raw.lat, raw.lon, stamp - raw.seen_pos * 1000, label, raw.gs, raw.track, 2500);
    }
    if (!row) continue;
    const other = byId.get(row.id);
    if (!other || row.seenAt > other.seenAt) byId.set(row.id, row);
  }
  const rows = [...byId.values()];
  if (rows.length > 3600) throw Error('The source exceeds the supported sample size. No partial count is shown.');
  if (!rows.length) throw Error('No usable recent positions were reported. Coverage is unknown.');
  return capture(body, {
    readAt: new Date(fetchedAt).toISOString(),
    name: sea ? 'Gulf of Finland and Baltic AIS' : 'Military aircraft reports',
    credit: sea ? 'Fintraffic / digitraffic.fi · CC BY 4.0' : '© ADSB.lol contributors · ODbL 1.0',
    source: sea ? 'https://www.digitraffic.fi/en/marine-traffic/' : 'https://www.adsb.lol/docs/open-data/api',
    terms: sea ? 'https://creativecommons.org/licenses/by/4.0/' : 'https://opendatacommons.org/licenses/odbl/1-0/',
    coverage: sea ? 'Finnish coastal receiver coverage. Anchorage is a reported navigation status. It does not establish a delay.'
      : 'Aircraft classified by the provider, where receivers report them. No estimate of total forces or missions.',
    method: (sea ? 'Ship-station identities only. ' : '') + 'Latest valid position per transmitter in the 15 minutes before the source update. Duplicates, old and invalid reports excluded.',
    snapshot: { kind, data: { updated: new Date(stamp).toISOString(), windowMinutes: 15, rows,
      received: measurements.length, excluded: measurements.length - rows.length } },
  }, stale);
}

export async function fetchActivity(kind: ActivityKind, cache: Pick<ProxiedFeedCache, 'read'>, signal: AbortSignal, now: number) {
  signal.throwIfAborted();
  if (kind === 'airRestrictions' || kind === 'seaRestrictions') {
    const reading = kind === 'airRestrictions'
      ? attachFirBoundaries(await readInternationalAirspace(cache, signal, now))
      : await readSeaRestrictions(cache, signal, now);
    const { rows, originalBody, stale, ...source } = reading;
    signal.throwIfAborted();
    return capture(originalBody, { ...source, snapshot: { kind, data: { rows, stale } } }, stale);
  }
  if (kind === 'passages') return passageCapture(new Date(now).toISOString());
  if (kind === 'europe') {
    const { snapshot, originalBody } = await readEurostatMaritimeWithOriginal(cache, signal);
    const source = snapshot.source;
    return capture(originalBody, { name: source.name, readAt: source.retrievedAt, source: source.url, terms: source.termsUrl,
      credit: source.attribution, coverage: source.coverage, method: source.modification, snapshot: { kind, data: snapshot } }, source.state === 'stale');
  }
  if (kind === 'singapore') {
    const { snapshot, originalBody } = await readSingaporeMaritimeWithOriginal(cache, signal);
    const series = [snapshot.total.source, snapshot.breakdown.source].filter(s => s.retrievedAt);
    if (!series.length) throw Error('Neither monthly series is available from Singapore.');
    const primary = series[0];
    return capture(originalBody, { name: 'Singapore vessel arrivals', readAt: primary.retrievedAt!, source: primary.url,
      terms: primary.termsUrl, credit: primary.attribution, coverage: primary.coverage, method: primary.modification,
      snapshot: { kind, data: snapshot } }, series.some(s => s.state === 'stale'));
  }
  const sea = kind === 'baltic';
  // Public fixed request, independent of camera and situation. Milliseconds, not seconds.
  const url = sea ? DIGITRAFFIC + '?from=' + (Math.floor(now / (5 * MINUTE)) * (5 * MINUTE) - 15 * MINUTE) : ADSB;
  const headers: Record<string, string> = { 'User-Agent': 'GodsEyeLocal/1.0 public research', Accept: 'application/json' };
  if (sea) { headers['Digitraffic-User'] = 'GodsEyeLocal/1.0'; headers['Accept-Encoding'] = 'gzip'; }
  const read = await cache.read(url, { headers, timeoutMs: 8_000, maxBytes: sea ? 1_750_000 : 5_000_000, json: true }, signal);
  if (read.state === 'refused') throw Error(read.notice);
  if (read.state === 'upstream_error') throw Error('The provider returned HTTP ' + read.answer.status + '.');
  return observationCapture(kind, read.answer.body, read.answer.fetchedAt, read.state === 'stale');
}
