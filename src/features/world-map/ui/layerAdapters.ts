import { checkedPosition, positionTime } from '../contracts/aircraftObservation';
import { noJson } from '../../../shared/noJson';
import { normalizeEonetEvents } from '../runtime/geographic-data/eonet';
import { fetchDistricts, fetchCamerasForDistrict } from '../runtime/geographic-data/txdotApi';
import { runPool } from '../../../utils/asyncPool';
import type { TexasCameraSnapshot } from './cameraSnapshot';

export class MapLayerRequestError extends Error {
  constructor(message: string, public readonly state: 'credentials' | 'error' = 'error') { super(message); }
}
export async function fetchLayerJson(path: string, signal: AbortSignal, receipt?: (headers: Headers) => void): Promise<any> {
  const response = await fetch(path, { signal, headers: { Accept: 'application/json' } });
  if (!response.ok) {
    const payload = await response.json().catch(noJson);
    const credentials = response.status === 401 || response.status === 403 || /not configured|missing.?key|credentials/i.test(String(payload.error || ''));
    const satelliteMessage=path.startsWith('/api/world-view/satellites')&&typeof payload.error==='string'?payload.error.slice(0,400):'';
    const next=typeof payload.nextRefreshAt==='string'&&Number.isFinite(Date.parse(payload.nextRefreshAt))?` Next refresh: ${new Date(payload.nextRefreshAt).toLocaleTimeString()}.`:'';
    throw new MapLayerRequestError(credentials ? 'Provider credentials or access are required.' : satelliteMessage ? satelliteMessage+next : `Provider request failed (${response.status}).`, credentials ? 'credentials' : 'error');
  }
  const type = response.headers.get('content-type') || '';
  if (!/application\/(?:[\w.-]+\+)?json|geo\+json/i.test(type)) throw new MapLayerRequestError('Provider returned a non-JSON response.');
  receipt?.(response.headers);
  try{return await response.json();}catch{signal.throwIfAborted();throw new MapLayerRequestError('Provider returned malformed JSON. The layer could not be refreshed.');}
}
export function validMapCoordinate(lat: unknown, lng: unknown) {
  // null/empty/missing positions are not 0,0. This matters for airborne and camera feeds.
  if ([lat, lng].some(value => value === null || value === undefined || typeof value === 'boolean' || (typeof value === 'string' && !value.trim()) || (typeof value !== 'number' && typeof value !== 'string'))) return false;
  return Number.isFinite(Number(lat)) && Math.abs(Number(lat)) <= 90 && Number.isFinite(Number(lng)) && Math.abs(Number(lng)) <= 180;
}
const arrayField = (payload: any, field: string): any[] => {
  if (!payload || !Array.isArray(payload[field])) throw new MapLayerRequestError(`Provider response is missing ${field}.`);
  return payload[field];
};
export function normalizeQuakes(payload: any) {
  return arrayField(payload, 'features').flatMap(feature => {
    const [lng, lat] = feature?.geometry?.coordinates || [];
    return validMapCoordinate(lat, lng) ? [{ id: feature.id, lat: Number(lat), lng: Number(lng), mag: typeof feature.properties?.mag==='number'&&Number.isFinite(feature.properties.mag)?feature.properties.mag:null, title: feature.properties?.title || 'Earthquake', url: feature.properties?.url, timestamp: feature.properties?.time }] : [];
  });
}
export function normalizeJamCams(payload: any) {
  if (!Array.isArray(payload)) throw new MapLayerRequestError('Provider returned an invalid camera list.');
  return payload.flatMap(camera => {
    if (!validMapCoordinate(camera?.lat, camera?.lon)) return [];
    const properties = Array.isArray(camera.additionalProperties) ? camera.additionalProperties : [];
    return [{ id: camera.id, name: camera.commonName, lat: Number(camera.lat), lng: Number(camera.lon), videoUrl: properties.find((p: any) => p.key === 'videoUrl')?.value || null, imageUrl: properties.find((p: any) => p.key === 'imageUrl')?.value || null }];
  });
}
export function normalizeOpenSky(payload: any) {
  if (payload?.states === null) return []; // documented no-current-aircraft result
  const at = Date.now();
  return arrayField(payload, 'states').flatMap(state => Array.isArray(state) && checkedPosition(state[0], state[6], state[5]) ? [{
    icao24: state[0].trim(), callsign: String(state[1] || 'UNKNOWN').trim(), country: state[2], lng: Number(state[5]), lat: Number(state[6]),
    alt: typeof state[7]==='number'&&Number.isFinite(state[7])?state[7]:typeof state[13]==='number'&&Number.isFinite(state[13])?state[13]:null, velocity: typeof state[9]==='number'&&Number.isFinite(state[9])?state[9]:null, heading: typeof state[10]==='number'&&Number.isFinite(state[10])?state[10]:null,
    // When the provider last had this position (OpenSky time_position, Unix seconds); the timeline replays at this time.
    positionAt: positionTime(state[3], 0, at),
  }] : []);
}
export function normalizeMilitary(payload: any) { return adsbRows(payload, true); }
export function normalizeRegionalAircraft(payload: any) {
  return adsbRows(payload, false).map(row => ({
    ...row, provider: 'ADSB.lol', country: undefined,
    // The civil layer and its replay, markers and research all consume metres/second.
    velocity: row.velocity === null ? null : row.velocity * 1852 / 3600,
  }));
}
function adsbRows(payload: any, military: boolean) {
  // ADSB.lol gives the response time (ms) and, per aircraft, how many seconds ago its position was received.
  const at = Date.now();
  return arrayField(payload, 'ac').flatMap(aircraft => {
    if (!checkedPosition(aircraft?.hex, aircraft?.lat, aircraft?.lon)) return [];
    const flags = aircraft.dbFlags;
    if (!military && flags !== undefined &&
      (!Number.isSafeInteger(flags) || flags < 0 || (flags & 1) !== 0)) return [];
    const altitude = aircraft.alt_baro === 'ground' ? 0
      : Number.isFinite(aircraft.alt_baro) ? aircraft.alt_baro
      : Number.isFinite(aircraft.alt_geom) ? aircraft.alt_geom : null;
    const heading = [aircraft.track, aircraft.mag_heading, aircraft.true_heading].find(Number.isFinite);
    return [{
      ...(!military && Number.isInteger(aircraft.nac_p) && aircraft.nac_p >= 1 && aircraft.nac_p <= 11 ? {nacp: Number(aircraft.nac_p)} : {}),
      positionAt: positionTime(payload.now, aircraft.seen_pos, at), icao24: aircraft.hex.trim(),
      callsign: typeof aircraft.flight === 'string' && aircraft.flight.trim() || 'UNKNOWN',
      type: typeof aircraft.t === 'string' && aircraft.t || (military ? 'MIL' : ''),
      desc: typeof aircraft.desc === 'string' && aircraft.desc || (military ? 'Military Aircraft' : ''),
      registration: typeof aircraft.r === 'string' ? aircraft.r : undefined,
      operator: typeof aircraft.ownOp === 'string' ? aircraft.ownOp : undefined,
      built: typeof aircraft.year === 'string' ? aircraft.year : undefined,
      lng: Number(aircraft.lon), lat: Number(aircraft.lat), alt: altitude === null ? null : altitude * .3048,
      velocity: Number.isFinite(aircraft.gs) ? aircraft.gs : null, heading: heading ?? null,
    }];
  });
}
export function normalizeFires(payload: any) {
  return arrayField(payload, 'fires').flatMap(fire => validMapCoordinate(fire?.latitude, fire?.longitude) ? [{ ...fire, lat: Number(fire.latitude), lng: Number(fire.longitude), title: `FIRMS ${fire.instrument || fire.source || 'fire'} · ${fire.acqDate || 'latest'}` }] : []);
}
/** Feodo C2 servers grouped by hosting country, placed at the anchor the server sends for that country (24 Nov 2026). */
export function normalizeCyberC2(payload: any) {
  const anchors = payload?.anchors && typeof payload.anchors === 'object' ? payload.anchors : {};
  const byCountry = new Map<string, any[]>();
  for (const row of arrayField(payload, 'indicators')) if (row?.source === 'feodo' && typeof row.country === 'string') byCountry.set(row.country, [...(byCountry.get(row.country) || []), row]);
  return [...byCountry].flatMap(([country, rows]) => {
    const anchor = anchors[country];
    if (!validMapCoordinate(anchor?.lat, anchor?.lng)) return [];
    const families = [...new Set(rows.flatMap((row) => Array.isArray(row.labels) ? row.labels : []))];
    return [{ id: `c2-${country}`, country, lat: Number(anchor.lat), lng: Number(anchor.lng), count: rows.length, families, servers: rows.map((row) => row.value),
      title: `${rows.length} botnet C2 ${rows.length === 1 ? 'server' : 'servers'} hosted in ${country}` }];
  });
}
/** Internet outages (internetOutages.ts): one marker per country with an outage, at its population centre. */
export function normalizeOutages(payload: any) {
  const anchors = payload?.anchors && typeof payload.anchors === 'object' ? payload.anchors : {};
  const byCountry = new Map<string, any[]>();
  for (const row of arrayField(payload, 'events')) for (const country of Array.isArray(row?.countries) ? row.countries : []) if (typeof country === 'string') byCountry.set(country, [...(byCountry.get(country) || []), row]);
  return [...byCountry].flatMap(([country, rows]) => {
    const anchor = anchors[country];
    if (!validMapCoordinate(anchor?.lat, anchor?.lng)) return [];
    const ongoing = rows.filter(row => !row.end).length, causes = [...new Set(rows.map(row => row.cause).filter(Boolean))];
    return [{ id: `outage-${country}`, country, lat: Number(anchor.lat), lng: Number(anchor.lng), count: rows.length, ongoing, causes, events: rows,
      title: `${rows.length} internet outage${rows.length === 1 ? '' : 's'} in ${country}${ongoing ? ` (${ongoing} ongoing)` : ''}` }];
  });
}
export const MAP_POINT_ADAPTERS = {
  cyberC2: { path: '/api/cyber/indicators', normalize: normalizeCyberC2 },
  outages: { path: '/api/world-map/layers/outages', normalize: normalizeOutages },
  earthquakes: { path: '/api/usgs/earthquakes/feed/v1.0/summary/all_day.geojson', normalize: normalizeQuakes },
  threats: { path: '/api/nasa/events?status=open&limit=100', normalize: (payload: any) => normalizeEonetEvents(arrayField(payload, 'events')).filter(event => validMapCoordinate(event.lat, event.lng)).map(event => ({ ...event, category: event.categoryTitle, status: event.status })) },
  firms: { path: '/api/firms/fires?source=VIIRS_SNPP_NRT&area=-180,-90,180,90&dayRange=1&limit=250', normalize: normalizeFires },
  cctv: { path: '/api/tfl/Place/Type/JamCam', normalize: normalizeJamCams },
  aviation: { path: '/api/opensky/states/all', normalize: normalizeOpenSky },
  milAviation: { path: '/api/adsb/mil', normalize: normalizeMilitary },
  satellites: { path: '/api/iss/satellites/25544', normalize: (payload: any) => {
    if (!validMapCoordinate(payload?.latitude, payload?.longitude) || !['number', 'string'].includes(typeof payload?.altitude) || (typeof payload?.altitude === 'string' && !payload.altitude.trim()) || !Number.isFinite(Number(payload?.altitude))) throw new MapLayerRequestError('Provider returned an invalid ISS position.');
    return [{ lat: Number(payload.latitude), lng: Number(payload.longitude), altitude: Number(payload.altitude) * 1000, velocity: Number(payload.velocity) || 0 }];
  } },
} as const;
export async function loadPointLayer(id: keyof typeof MAP_POINT_ADAPTERS, signal: AbortSignal) {
  const adapter = MAP_POINT_ADAPTERS[id];
  const payload = await fetchLayerJson(adapter.path, signal);
  // Only these two registered memory bridges consume upstream provenance.
  // Other layers keep every normalized record, not a second unused raw copy.
  return { rows: adapter.normalize(payload), payload: id === 'threats' || id === 'firms' || id === 'earthquakes' || id === 'cyberC2' || id === 'outages' ? payload : undefined };
}
export async function loadTexasCameras(signal: AbortSignal): Promise<TexasCameraSnapshot> {
  const districts = await fetchDistricts(signal);
  let failures = 0;
  const collections: Awaited<ReturnType<typeof fetchCamerasForDistrict>>[] = [];
  const results: TexasCameraSnapshot['districts'] = [];
  await runPool(districts, 3, async district => {
    try { collections.push(await fetchCamerasForDistrict(district.code, signal)); results.push({ code: district.code, status: 'ok' }); }
    catch (error) { if (signal.aborted) throw error; failures += 1; results.push({ code: district.code, status: 'error' }); }
  });
  signal.throwIfAborted();
  if (failures === districts.length && failures) throw new MapLayerRequestError('All TxDOT districts failed to respond.');
  return { rows: collections.flat(), failures, districts: results.sort((a, b) => a.code.localeCompare(b.code)) };
}
