import type { Express, RequestHandler } from 'express';
import { countryAnchors, type CountryAnchor } from './cyberIndicators';

/** Internet outages for World Map (owner, 28 Nov 2026: "cable flow and outage data"). Two open sources, each read on its
 * own and reported when it fails, never filled in:
 * - Cloudflare Radar outage annotations: reported outages with their cause (for example a cable cut or a power cut),
 *   scope and country. Needs the operator's free Radar API token (CLOUDFLARE_RADAR_TOKEN); without it the source says so.
 * - IODA (Georgia Tech): outage events detected from its signals, by country. No key.
 * An outage is a country-level record: its marker sits at the country's population centre, and the summary says so. */

export type OutageEvent = { id: string; source: 'cloudflare-radar' | 'ioda'; countries: string[]; start: string; end: string | null; cause: string | null; type: string | null;
  scope: string | null; description: string | null; link: string | null; score: number | null };
export type OutageSourceStatus = { id: 'cloudflare-radar' | 'ioda'; name: string; state: 'ready' | 'unavailable' | 'credentials'; count: number; error?: string; url: string };
export type OutageSnapshot = { events: OutageEvent[]; sources: OutageSourceStatus[]; anchors: Record<string, CountryAnchor>; retrievedAt: string; note: string };

const RADAR_URL = 'https://api.cloudflare.com/client/v4/radar/annotations/outages?dateRange=7d&limit=100&format=json';
// Filter before the provider applies its row limit. An unfiltered page may contain only networks and regions.
const IODA_URL = (from: number, until: number) => `https://api.ioda.inetintel.cc.gatech.edu/v2/outages/events?from=${from}&until=${until}&entityType=country&limit=200`;
const CODE = /^[A-Z]{2}$/;
const isoOrNull = (value: unknown) => { if (value === null || value === undefined || value === '') return null; const at = typeof value === 'number' ? value * (value < 1e12 ? 1000 : 1) : Date.parse(String(value)); return Number.isFinite(at) && Math.abs(at) <= 8.64e15 ? new Date(at).toISOString() : null; };
const text = (value: unknown, max = 600) => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;

/** Radar's outage annotations → events. Unknown fields stay missing. */
export function parseRadarOutages(json: any): OutageEvent[] {
  const list = json?.result?.annotations;
  if (!Array.isArray(list)) throw Error('Cloudflare Radar returned an unexpected answer.');
  return list.flatMap((row: any): OutageEvent[] => {
    const countries = [...new Set([...(Array.isArray(row?.locations) ? row.locations : []), ...(Array.isArray(row?.locationsDetails) ? row.locationsDetails.map((item: any) => item?.code) : [])]
      .map((code: unknown) => String(code || '').toUpperCase()).filter(code => CODE.test(code)))];
    const start = isoOrNull(row?.startDate);
    if (!countries.length || !start) return [];
    const link = text(row?.linkedUrl, 2000);
    return [{ id: `radar:${String(row?.id || start + countries.join(','))}`.slice(0, 200), source: 'cloudflare-radar', countries, start, end: isoOrNull(row?.endDate),
      cause: text(row?.outage?.outageCause, 80), type: text(row?.outage?.outageType, 80), scope: text(row?.scope, 200), description: text(row?.description),
      link: link && /^https?:\/\//i.test(link) ? link : null, score: null }];
  });
}

/** IODA's outage events → events (country entities only). */
export function parseIodaEvents(json: any): OutageEvent[] {
  const list = Array.isArray(json?.data) ? json.data : Array.isArray(json?.data?.events) ? json.data.events : null;
  if (!list || json.error) throw Error('IODA returned an unexpected answer.');
  return list.flatMap((row: any): OutageEvent[] => {
    const location = String(row?.location || (row?.entity ? `${row.entity.type}/${row.entity.code}` : ''));
    const match = /^country\/([A-Za-z]{2})$/.exec(location);
    const start = isoOrNull(row?.start ?? row?.from);
    if (!match || !start) return [];
    const duration = Number(row?.duration);
    const end = duration > 0 ? isoOrNull(Date.parse(start) + duration * 1000) : null;
    if (row.duration != null && (!Number.isFinite(duration) || duration < 0 || (duration > 0 && !end))) return [];
    const score = row.score == null || row.score === '' ? NaN : Number(row.score);
    return [{ id: `ioda:${match[1].toUpperCase()}:${start}:${String(row?.datasource || '')}`.slice(0, 200), source: 'ioda', countries: [match[1].toUpperCase()], start,
      end, cause: null, type: text(row?.datasource, 60), scope: null,
      description: null, link: null, score: Number.isFinite(score) ? score : null }];
  });
}

type FetchJson = (url: string, init: { headers: Record<string, string> }, signal?: AbortSignal) => Promise<unknown>;
export async function readOutages(fetchJson: FetchJson, radarToken: string | null, now = Date.now(), signal?: AbortSignal): Promise<Omit<OutageSnapshot, 'anchors'>> {
  const sources: OutageSourceStatus[] = [], events: OutageEvent[] = [];
  const until = Math.floor(now / 1000), from = until - 7 * 86400;
  // Keep events that overlap the period, even when detection started earlier.
  const overlaps = ({start, end}: OutageEvent) => Date.parse(start) <= now &&
    (!end || (Date.parse(end) >= from * 1000 && Date.parse(end) >= Date.parse(start)));
  if (!radarToken) sources.push({ id: 'cloudflare-radar', name: 'Cloudflare Radar outage reports', state: 'credentials', count: 0, url: 'https://radar.cloudflare.com/outage-center', error: 'Add a free Cloudflare Radar API token (CLOUDFLARE_RADAR_TOKEN) in Settings to show reported outages and their causes.' });
  else {
    try { const found = parseRadarOutages(await fetchJson(RADAR_URL, { headers: { Authorization: `Bearer ${radarToken}`, Accept: 'application/json' } }, signal)).filter(overlaps); events.push(...found); sources.push({ id: 'cloudflare-radar', name: 'Cloudflare Radar outage reports', state: 'ready', count: found.length, url: 'https://radar.cloudflare.com/outage-center' }); }
    catch (error) { sources.push({ id: 'cloudflare-radar', name: 'Cloudflare Radar outage reports', state: 'unavailable', count: 0, url: 'https://radar.cloudflare.com/outage-center', error: error instanceof Error ? error.message.slice(0, 200) : 'unavailable' }); }
  }
  try { const found = parseIodaEvents(await fetchJson(IODA_URL(from, until), { headers: { Accept: 'application/json' } }, signal)).filter(overlaps); events.push(...found); sources.push({ id: 'ioda', name: 'IODA outage detection (Georgia Tech)', state: 'ready', count: found.length, url: 'https://ioda.inetintel.cc.gatech.edu/' }); }
  catch (error) { sources.push({ id: 'ioda', name: 'IODA outage detection (Georgia Tech)', state: 'unavailable', count: 0, url: 'https://ioda.inetintel.cc.gatech.edu/', error: error instanceof Error ? error.message.slice(0, 200) : 'unavailable' }); }
  return { events: events.sort((a, b) => b.start.localeCompare(a.start)), sources, retrievedAt: new Date(now).toISOString(),
    note: 'Country-level outages from the last 7 days. Markers sit at each country\'s population centre; the sources give the country, not the place.' };
}

const TTL_MS = 10 * 60_000;
type CityRow = Parameters<typeof countryAnchors>[0][number];
export function registerInternetOutageRoutes(app: Express, read: RequestHandler, fetchJson: FetchJson, radarToken: () => string | null) {
  let cached: { at: number; value: OutageSnapshot } | null = null, inflight: Promise<OutageSnapshot> | null = null, anchors: Record<string, CountryAnchor> | null = null;
  const snapshot = async (refresh = false): Promise<OutageSnapshot> => {
    if (refresh) cached = null;
    if (!cached || Date.now() - cached.at > TTL_MS) {
      inflight ||= readOutages(fetchJson, radarToken()).then(async value => {
        anchors ||= countryAnchors((await import('../runtime/geographic-data/gazetteer/cityCatalog')).default as unknown as CityRow[]);
        const countries = new Set(value.events.flatMap(event => event.countries));
        return { ...value, anchors: Object.fromEntries([...countries].flatMap(code => anchors![code] ? [[code, anchors![code]]] : [])) };
      }).finally(() => { inflight = null; });
      cached = { at: Date.now(), value: await inflight };
    }
    return cached.value;
  };
  app.get('/api/world-map/layers/outages', read, async (req, res) => {
    try {
      const value = await snapshot(req.query.refresh === '1');
      res.setHeader('Cache-Control', 'no-store');
      res.json(value);
    } catch { res.status(502).json({ error: 'The outage sources could not be read.' }); }
  });
  /** The same reading for the live sources (live/mapLiveSources.ts). */
  return { snapshot };
}
