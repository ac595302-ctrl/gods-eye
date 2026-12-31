/** The same evidence contract is used by the globe, replay and live research. */
export const ADSB_ATTRIBUTION = 'ADSB.lol contributors · ODbL 1.0';

/** Live OpenSky access does not confer permission to copy a selected observation into a saved card or news layer. */
export function isOpenSkyObservation(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const observation = value as { aircraft?: { sample?: { provider?: unknown } }; source?: unknown; layerId?: unknown; id?: unknown };
  return observation.aircraft?.sample?.provider === 'OpenSky' || observation.source === 'OpenSky'
    && (Boolean(observation.aircraft) || observation.layerId === 'aviation' || typeof observation.id === 'string' && observation.id.startsWith('aviation:'));
}

export interface AircraftSample {
  provider: 'OpenSky' | 'ADSB.lol';
  /** Only the rounded point submitted to the public feed, never a saved place or search. */
  region?: string;
  earlier: boolean;
  receivedAt: number;
  /** Absent if the proxy did not supply a trustworthy acquisition time. */
  fetchedAt?: number;
}

export function checkedPosition(id: unknown, lat: unknown, lng: unknown) {
  return typeof id === 'string' && id.trim().length > 0 && id.length <= 64 &&
    typeof lat === 'number' && Number.isFinite(lat) && Math.abs(lat) <= 90 &&
    typeof lng === 'number' && Number.isFinite(lng) && Math.abs(lng) <= 180;
}

/** OpenSky uses seconds, ADSB v2 normally uses ms; some readsb responses use seconds.
 * A receipt time is never evidence of the last reported aircraft position. */
export function positionTime(raw: unknown, secondsAgo: unknown, receivedAt = Date.now()) {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0 ||
      typeof secondsAgo !== 'number' || !Number.isFinite(secondsAgo) || secondsAgo < 0) return null;
  const epoch = raw < 100_000_000_000 ? raw * 1000 : raw;
  const observed = Math.round(epoch - secondsAgo * 1000);
  return observed > 0 && epoch <= receivedAt + 60_000 ? observed : null;
}

export function sampleArea(region: string) {
  const [lat, lng] = region.split('/').map(Number);
  return `250 nm around ${lat.toFixed(1)}°, ${lng.toFixed(1)}°`;
}

export function describeSample(sample: AircraftSample) {
  const scope = sample.region ? sampleArea(sample.region) + '. Flagged military aircraft excluded.' : 'Coverage varies by receiver.';
  const stamp = sample.fetchedAt
    ? `Fetched ${new Date(sample.fetchedAt).toISOString()}.`
    : 'Provider retrieval time unknown.';
  const credit = sample.provider === 'ADSB.lol' ? ADSB_ATTRIBUTION : 'OpenSky';
  return `${credit} · ${scope} ${stamp}${sample.earlier ? ' Earlier snapshot.' : ''}`;
}
