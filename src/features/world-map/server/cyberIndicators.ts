import type { Express, RequestHandler } from 'express';

/** Public threat indicators (24 Nov 2026), free and public domain, read the way OSIRIS reads them and never from X itself:
 * - Feodo Tracker (abuse.ch): botnet command-and-control servers, each with its hosting country, network and malware family
 *   (CC0). A listing, not an observed attack.
 * - TweetFeed: indicators that security researchers post on X, collected into a public CSV (CC0), each with the post's link.
 *   The app reads the CSV from GitHub; it does not call X.
 * Each source is cached for 30 minutes and fails on its own; a failed source is reported, never filled in. */
export type CyberIndicator = {
  id: string; source: 'feodo' | 'tweetfeed'; type: 'ip' | 'domain' | 'url' | 'sha256' | 'md5'; value: string;
  /** Feodo: the malware family; TweetFeed: the post's tags (for example #Cobaltstrike). */
  labels: string[]; firstSeen: string; lastSeen?: string; country?: string; network?: string; status?: string;
  /** TweetFeed: the researcher's handle and the post. */
  reporter?: string; reference?: string;
};
/** `limited`: the source held more rows than the reader keeps, so `count` is a cap, not the source's total. */
export type CyberSourceStatus = { id: 'feodo' | 'tweetfeed'; name: string; licence: string; url: string; count: number; limited?: true; error?: string };
/** Where a country's markers sit: the population-weighted centre of its cities. The data gives only the country. */
export type CountryAnchor = { lat: number; lng: number };
export type CyberIndicatorSnapshot = { indicators: CyberIndicator[]; sources: CyberSourceStatus[]; anchors: Record<string, CountryAnchor>; retrievedAt: string; note: string };

type CityRow = [number, string[], number, number, string, string, number];
/** Population-weighted centre per country from the gazetteer (GeoNames cities); computed once, on first use. */
export function countryAnchors(rows: readonly CityRow[]): Record<string, CountryAnchor> {
  const sums = new Map<string, { lat: number; lng: number; weight: number }>();
  for (const [, , lat, lng, country, , population] of rows) {
    if (!/^[A-Z]{2}$/.test(country) || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const weight = Math.max(1, Number(population) || 1), sum = sums.get(country) || { lat: 0, lng: 0, weight: 0 };
    sum.lat += lat * weight; sum.lng += lng * weight; sum.weight += weight; sums.set(country, sum);
  }
  return Object.fromEntries([...sums].map(([country, sum]) => [country, { lat: Number((sum.lat / sum.weight).toFixed(3)), lng: Number((sum.lng / sum.weight).toFixed(3)) }]));
}

const FEODO_URL = 'https://feodotracker.abuse.ch/downloads/ipblocklist.json';
const TWEETFEED_URL = 'https://raw.githubusercontent.com/0xDanielLopez/TweetFeed/master/month.csv';
export const FEODO_LIMIT = 2000, TWEETFEED_LIMIT = 1500;
const TYPES = new Set(['ip', 'domain', 'url', 'sha256', 'md5']);
const iso = (value: unknown) => { const text = String(value || '').trim(); const at = Date.parse(text.includes('T') ? text : text.replace(' ', 'T') + 'Z'); return Number.isFinite(at) ? new Date(at).toISOString() : ''; };

/** Feodo Tracker's JSON blocklist → indicators. */
export function parseFeodo(json: unknown, limit = 2000): CyberIndicator[] {
  if (!Array.isArray(json)) throw Error('Feodo Tracker returned an unexpected list.');
  return json.slice(0, limit).flatMap((row: any): CyberIndicator[] => {
    const ip = String(row?.ip_address || '').trim();
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return [];
    const country = /^[A-Z]{2}$/.test(String(row.country || '')) ? String(row.country) : undefined;
    return [{ id: `feodo:${ip}:${row.port ?? ''}`, source: 'feodo', type: 'ip', value: row.port ? `${ip}:${row.port}` : ip, labels: row.malware ? [String(row.malware)] : [],
      firstSeen: iso(row.first_seen), ...(iso(row.last_online) ? { lastSeen: iso(row.last_online) } : {}), ...(country ? { country } : {}),
      ...(row.as_name ? { network: `AS${row.as_number} ${row.as_name}` } : {}), ...(row.status ? { status: String(row.status) } : {}) }];
  });
}

/** One CSV line, quotes respected. */
function csvLine(line: string) {
  const out: string[] = []; let field = '', quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) { if (char === '"' && line[index + 1] === '"') { field += '"'; index += 1; } else if (char === '"') quoted = false; else field += char; }
    else if (char === '"') quoted = true; else if (char === ',') { out.push(field); field = ''; } else field += char;
  }
  out.push(field);
  return out;
}

/** TweetFeed's month CSV (date,user,type,value,tags,tweet) → indicators from the last `days` days, newest first. */
export function parseTweetFeed(csv: string, now = Date.now(), days = 7, limit = 1500): CyberIndicator[] {
  const from = now - days * 86_400_000;
  return csv.split(/\r?\n/).filter(Boolean).flatMap((line): CyberIndicator[] => {
    const [date, user, type, value, tags, post] = csvLine(line);
    const at = iso(date);
    if (!at || Date.parse(at) < from || !TYPES.has(String(type).toLowerCase()) || !value?.trim()) return [];
    const reference = /^https:\/\/(x|twitter)\.com\//.test(post || '') ? post : undefined;
    return [{ id: `tweetfeed:${type}:${value.trim()}`, source: 'tweetfeed', type: String(type).toLowerCase() as CyberIndicator['type'], value: value.trim(),
      labels: String(tags || '').split(/\s+/).filter((tag) => tag.startsWith('#')).slice(0, 6), firstSeen: at,
      ...(user ? { reporter: user.replace(/^@?/, '@') } : {}), ...(reference ? { reference } : {}) }];
  }).sort((a, b) => b.firstSeen.localeCompare(a.firstSeen)).slice(0, limit);
}

type FetchText = (url: string, signal?: AbortSignal) => Promise<string>;
export async function readCyberIndicators(fetchText: FetchText, now = Date.now(), signal?: AbortSignal, anchorsOf: (countries: string[]) => Record<string, CountryAnchor> = () => ({})): Promise<CyberIndicatorSnapshot> {
  const sources: CyberSourceStatus[] = [], indicators: CyberIndicator[] = [];
  // Each parser reads one row past its limit, so a full list is reported as limited rather than as the source's total.
  const read = async (id: CyberSourceStatus['id'], name: string, url: string, parse: (text: string, limit: number) => CyberIndicator[], limit: number) => {
    try {
      const all = parse(await fetchText(url, signal), limit + 1), rows = all.slice(0, limit); indicators.push(...rows);
      sources.push({ id, name, licence: 'CC0 (public domain)', url, count: rows.length, ...(all.length > limit ? { limited: true as const } : {}) });
    }
    catch (error) { sources.push({ id, name, licence: 'CC0 (public domain)', url, count: 0, error: error instanceof Error ? error.message.slice(0, 200) : 'The source did not answer.' }); }
  };
  await Promise.all([
    read('feodo', 'Feodo Tracker (abuse.ch) botnet C2 servers', FEODO_URL, (text, limit) => parseFeodo(JSON.parse(text), limit), FEODO_LIMIT),
    read('tweetfeed', 'TweetFeed: indicators researchers posted on X', TWEETFEED_URL, (text, limit) => parseTweetFeed(text, now, 7, limit), TWEETFEED_LIMIT),
  ]);
  const countries = [...new Set(indicators.flatMap((indicator) => indicator.country ? [indicator.country] : []))];
  return { indicators, sources, anchors: anchorsOf(countries), retrievedAt: new Date(now).toISOString(),
    note: 'Listings and researcher reports, not observed attacks. Feodo gives each server\'s hosting country; TweetFeed gives no location.' };
}

const TTL_MS = 30 * 60_000;
/** `retain` keeps each indicator in Unified Memory after the answer, 50 per slice with views answered first; an
 * indicator already kept is not written again (24 Nov 2026). */
export function registerCyberIndicatorRoutes(app: Express, read: RequestHandler, fetchText: FetchText, retain?: (indicators: CyberIndicator[]) => unknown) {
  const kept = new Set<string>(); let retaining = false;
  const retainLater = (indicators: CyberIndicator[]) => {
    if (!retain || retaining) return;
    const pending = indicators.filter((item) => !kept.has(item.id));
    if (!pending.length) return;
    retaining = true;
    void (async () => {
      const { yieldToForeground } = await import('../../../server/foregroundPriority');
      for (let index = 0; index < pending.length; index += 50) {
        await yieldToForeground();
        const slice = pending.slice(index, index + 50);
        try { retain(slice); for (const item of slice) kept.add(item.id); } catch (error) { console.warn('Threat indicators were read but not retained in Memory:', error instanceof Error ? error.message : 'unknown error'); }
      }
    })().finally(() => { retaining = false; });
  };
  let anchors: Record<string, CountryAnchor> | null = null;
  const anchorsOf = async (countries: string[]) => {
    anchors ||= countryAnchors((await import('../runtime/geographic-data/gazetteer/cityCatalog')).default as unknown as CityRow[]);
    return Object.fromEntries(countries.flatMap((country) => anchors![country] ? [[country, anchors![country]]] : []));
  };
  let cached: { at: number; value: CyberIndicatorSnapshot } | null = null, inflight: Promise<CyberIndicatorSnapshot> | null = null;
  app.get('/api/cyber/indicators', read, async (req, res) => {
    try {
      if (req.query.refresh === '1') cached = null;
      if (!cached || Date.now() - cached.at > TTL_MS) {
        inflight ||= readCyberIndicators(fetchText).then(async (value) => ({ ...value, anchors: await anchorsOf(Object.keys(Object.fromEntries(value.indicators.flatMap((item) => item.country ? [[item.country, 1]] : [])))) }))
          .finally(() => { inflight = null; });
        const value = await inflight;
        cached = { at: Date.now(), value };
        retainLater(value.indicators);
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json(cached.value);
    } catch { res.status(502).json({ error: 'The threat-indicator sources are unavailable.' }); }
  });
}
