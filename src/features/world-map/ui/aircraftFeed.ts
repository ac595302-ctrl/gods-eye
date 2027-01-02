import { ADSB_ATTRIBUTION, regionalAccuracy, sampleArea, type AircraftSample } from '../contracts/aircraftObservation';
import type { SituationArea } from '../contracts/situationFilter';
import { fetchLayerJson, MAP_POINT_ADAPTERS, MapLayerRequestError, normalizeRegionalAircraft, validMapCoordinate } from './layerAdapters';

export class OpenSkyAccessChanged extends MapLayerRequestError {
  constructor() { super('OpenSky operational access is unavailable.', 'credentials'); }
}

export async function readOpenSkyAccess(signal: AbortSignal): Promise<boolean> {
  try {
    const status = await fetchLayerJson('/api/aircraft/provider-access', signal);
    return status?.openSkyOperational === true;
  } catch {
    signal.throwIfAborted();
    return false;
  }
}

// Use the same public 250 nm point feed and half-degree grid as Ask Map. Never
// pass a saved watch, its words or a location name to either upstream service.
export function aircraftRegion(area: SituationArea | null | undefined, center: {lat: number; lng: number}) {
  const lat = area ? (area.north + area.south) / 2 : center.lat;
  const lng = area ? (area.west + area.east + (area.west > area.east ? 360 : 0)) / 2 : center.lng;
  const west = lng > 180 ? lng - 360 : lng;
  if (!validMapCoordinate(lat, west)) return '';
  return [Math.round(lat * 2) / 2, Math.round(west * 2) / 2].join('/');
}

export async function loadAircraft(signal: AbortSignal, region?: string, openSkyAllowed = false) {
  const primary = region === undefined ? 'milAviation' : 'aviation';
  async function read(path: string, regional: boolean) {
    let fetchedAt = 0, stale = false;
    const data = await fetchLayerJson(path, signal, headers => {
      fetchedAt = Date.parse(headers.get('X-Feed-Fetched-At') || '');
      stale = headers.get('X-Feed-Cache') === 'stale';
    });
    const civil = regional ? normalizeRegionalAircraft(data) : undefined;
    const rows = civil ?? MAP_POINT_ADAPTERS[primary].normalize(data);
    signal.throwIfAborted();
    const receivedAt = Date.now();
    const dated = Number.isFinite(fetchedAt) && fetchedAt > 0 && fetchedAt <= receivedAt + 60_000;
    if (!dated) fetchedAt = receivedAt;
    else fetchedAt = Math.min(receivedAt, fetchedAt);
    if (Date.now() - fetchedAt > 30 * 60_000) throw new MapLayerRequestError('Aircraft snapshot expired.');
    const sample: AircraftSample = {
      provider: regional || primary === 'milAviation' ? 'ADSB.lol' : 'OpenSky',
      ...(civil && region ? { region, accuracy: regionalAccuracy(civil) } : {}), earlier: stale, receivedAt, ...(dated && { fetchedAt }),
    };
    // One metadata object per response, also retained by the bounded position history.
    return { rows, fetchedAt, regional, stale, sample };
  }
  let earlier: Awaited<ReturnType<typeof read>> | undefined;
  if (region === undefined || openSkyAllowed) {
    if (region !== undefined && !await readOpenSkyAccess(signal)) throw new OpenSkyAccessChanged();
    try {
      earlier = await read(MAP_POINT_ADAPTERS[primary].path, false);
      if (!earlier.stale || !region) return earlier;
    } catch (error) {
      signal.throwIfAborted();
      // The permission may have been retired between the status and provider requests.
      if (region !== undefined && error instanceof MapLayerRequestError && error.state === 'credentials' && !await readOpenSkyAccess(signal)) throw new OpenSkyAccessChanged();
      if (!region) throw error;
    }
  }
  if (!region) throw new MapLayerRequestError('Choose a valid map location to read regional aircraft.');
  try {
    const result = await read('/api/adsb/point/' + region + '/250', true);
    return earlier && earlier.fetchedAt > result.fetchedAt ? earlier : result;
  } catch (error) {
    signal.throwIfAborted();
    if (earlier) return earlier;
    throw error;
  }
}

export function aircraftReceipt(value: Awaited<ReturnType<typeof loadAircraft>>) {
  return { updatedAt: value.fetchedAt, aircraftSample: value.sample, ...(value.regional || value.stale || !value.sample?.fetchedAt ? {
    state: 'partial' as const,
    message: [value.regional && `${ADSB_ATTRIBUTION} · ${value.sample?.region ? sampleArea(value.sample.region) : 'regional coverage within 250 nm'}. Flagged military aircraft excluded.`,
      !value.sample?.fetchedAt && 'Provider retrieval time unknown.',
      value.stale && 'Earlier snapshot. Refresh unavailable.'].filter(Boolean).join(' '),
  } : {}) };
}
