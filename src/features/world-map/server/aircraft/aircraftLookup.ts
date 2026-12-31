/** One flight-card lookup (owner, 23 Nov 2026: the card did not say where a plane is going, who registered it, or
 * show a photo). Public aircraft registry and filed-route data plus a credited public photo, fetched server-side
 * with fixed upstreams, validated inputs, small bodies and a bounded in-memory cache. Each part is optional: a
 * failed or empty source leaves that part null, never a guess. */
export interface AircraftLookup {
  aircraft: null | { registration?: string; type?: string; icaoType?: string; manufacturer?: string; owner?: string; ownerCountry?: string; photo?: string; photoThumbnail?: string };
  route: null | { callsign: string; airline?: string; origin?: AirportInfo; destination?: AirportInfo };
  photo: null | { src: string; link?: string; photographer?: string; source: string };
  sources: string[];
  /** The registry or the route source did not answer (an unknown aircraft is an answer). Its part is then not read, which
   * is not the same as not published, and the result is not kept. */
  unanswered?: true;
}
export interface AirportInfo { name?: string; city?: string; country?: string; iata?: string; icao?: string }
type Fetch = (url: string, signal: AbortSignal) => Promise<unknown>;

const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim().slice(0, 160) : undefined;
const https = (value: unknown) => { const v = text(value); return v && /^https:\/\//.test(v) ? v : undefined; };
const airport = (value: any): AirportInfo | undefined => value && typeof value === 'object'
  ? {name: text(value.name), city: text(value.municipality), country: text(value.country_name), iata: text(value.iata_code), icao: text(value.icao_code)} : undefined;
export const validHex = (hex: string) => /^[0-9a-f]{6}$/.test(hex);
export const validCallsign = (callsign: string) => /^[A-Z0-9]{3,8}$/.test(callsign);

export async function lookupAircraft(hex: string, callsign: string, fetchJson: Fetch, signal: AbortSignal): Promise<AircraftLookup> {
  let unanswered = false;
  const settle = <T>(promise: Promise<T>) => promise.catch(() => null);
  const needed = <T>(promise: Promise<T>) => promise.catch((error: { upstreamStatus?: number }) => { if (error?.upstreamStatus !== 404) unanswered = true; return null; });
  const [record, flight, photos] = await Promise.all([
    needed(fetchJson(`https://api.adsbdb.com/v0/aircraft/${hex}`, signal)),
    callsign ? needed(fetchJson(`https://api.adsbdb.com/v0/callsign/${callsign}`, signal)) : Promise.resolve(null),
    settle(fetchJson(`https://api.planespotters.net/pub/photos/hex/${hex}`, signal)),
  ]) as any[];
  const a = record?.response?.aircraft, r = flight?.response?.flightroute, p = Array.isArray(photos?.photos) ? photos.photos[0] : null;
  const aircraft = a && typeof a === 'object' ? {registration: text(a.registration), type: text(a.type), icaoType: text(a.icao_type), manufacturer: text(a.manufacturer),
    owner: text(a.registered_owner), ownerCountry: text(a.registered_owner_country_name), photo: https(a.url_photo), photoThumbnail: https(a.url_photo_thumbnail)} : null;
  const route = r && typeof r === 'object' ? {callsign, airline: text(r.airline?.name), origin: airport(r.origin), destination: airport(r.destination)} : null;
  const spotted = p ? https(p.thumbnail_large?.src) || https(p.thumbnail?.src) : undefined;
  const photo = spotted ? {src: spotted, link: https(p.link), photographer: text(p.photographer), source: 'Planespotters.net'}
    : aircraft?.photo ? {src: aircraft.photo, source: 'airport-data.com'} : null;
  const sources = [aircraft || route ? 'ADSBdb' : '', spotted ? 'Planespotters.net' : ''].filter(Boolean);
  return {aircraft, route, photo, sources, ...(unanswered ? {unanswered} : {})};
}

/** Small LRU so reopening a card or many viewers of one plane cost one upstream read per 6 hours. */
export function createAircraftCache(limit = 500, ttlMs = 6 * 3600_000) {
  const entries = new Map<string, {at: number; value: AircraftLookup}>();
  return {
    get(key: string, now = Date.now()) { const hit = entries.get(key); if (!hit || now - hit.at > ttlMs) { entries.delete(key); return undefined; } entries.delete(key); entries.set(key, hit); return hit.value; },
    set(key: string, value: AircraftLookup, now = Date.now()) { entries.set(key, {at: now, value}); while (entries.size > limit) entries.delete(entries.keys().next().value!); },
  };
}
