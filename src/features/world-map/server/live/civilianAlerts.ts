import { load } from 'cheerio';
import type { Express, RequestHandler } from 'express';
import { createHttpRequestLifetime } from '../../../../server/httpRequestLifetime';
import { CIVILIAN_ALERT_MAX_AGE_MS, CIVILIAN_ALERT_PATH, type CivilianAlertFeature, type CivilianAlertGeometry, type CivilianAlertPosition, type CivilianAlertSnapshot, type CivilianAlertSource } from '../../contracts/civilianAlerts';
import type { FeedRead, FeedRequest, ProxiedFeedPolicy } from '../proxiedFeedCache';
import { ALERT_DIRECTORY_PATH } from '../../contracts/civilianAlerts';
import { parseAuthorityDirectory } from './authorityDirectory';

/** Fixed, public alerting authority endpoints. No derived event locations, private feeds, credentials or guessed areas. */
const SOURCE_DEFINITIONS = [
  { id: 'us-nws', name: 'US National Weather Service', coverage: 'US and territories · active public NWS warnings and advisories', url: 'https://www.weather.gov/', endpoint: 'https://api.weather.gov/alerts/active?status=actual&message_type=alert,update', type: 'nws' },
  { id: 'ca-eccc', name: 'Environment and Climate Change Canada', coverage: 'Canada · weather alerts', url: 'https://weather.gc.ca/', endpoint: 'https://api.weather.gc.ca/collections/weather-alerts/items?f=json&limit=1000', type: 'canada' },
  { id: 'nz-nema', name: 'New Zealand National Emergency Management Agency', coverage: 'New Zealand · Emergency Mobile Alerts', url: 'https://www.civildefence.govt.nz/', endpoint: 'https://alerthub.civildefence.govt.nz/atom/pwp', type: 'cap' },
  { id: 'nz-metservice', name: 'New Zealand MetService', coverage: 'New Zealand · severe weather, thunderstorm and road snowfall warnings', url: 'https://www.metservice.com/', endpoint: 'https://alerts.metservice.com/cap/atom', type: 'cap' },
  { id: 'gdacs', name: 'Global Disaster Awareness and Coordination System, GDACS', coverage: 'Worldwide · current orange and red multi-hazard impact assessments. These are estimated hazard notifications, not local civil protection orders.', url: 'https://www.gdacs.org/', endpoint: 'https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?alertlevel=Orange%3BRed', type: 'gdacs' },
  { id: 'de-dwd', name: 'Deutscher Wetterdienst', coverage: 'Germany · weather warnings', url: 'https://www.dwd.de/EN/', endpoint: 'https://www.dwd.de/DWD/warnungen/cap-feed/en/rss.xml', type: 'cap' },
] as const;
type Definition = typeof SOURCE_DEFINITIONS[number];
export const CIVILIAN_ALERT_FEED_POLICIES: readonly ProxiedFeedPolicy[] = [
  { host: 'severeweather.wmo.int', label: 'WMO authority directory', minIntervalMs: 24 * 3600_000, maxStaleMs: 7 * 24 * 3600_000, basis: 'Directory links only, on demand, one snapshot a day.' },
  { host: 'api.weather.gc.ca', label: 'Canada weather alerts', minIntervalMs: 5 * 60_000, maxStaleMs: CIVILIAN_ALERT_MAX_AGE_MS, basis: 'Bounded, user-enabled public GeoMet research read.' },
  { host: 'alerthub.civildefence.govt.nz', label: 'New Zealand Emergency Mobile Alerts', minIntervalMs: 60_000, maxStaleMs: CIVILIAN_ALERT_MAX_AGE_MS, maxPer24h: 2880, basis: 'Public CAP feed and linked messages, with bounded reads.' },
  { host: 'alerts.metservice.com', label: 'New Zealand MetService', minIntervalMs: 5 * 60_000, maxStaleMs: CIVILIAN_ALERT_MAX_AGE_MS, maxPer24h: 576, basis: 'Public CAP feed and linked message reads.' },
  { host: 'www.gdacs.org', label: 'GDACS hazard assessments', minIntervalMs: 5 * 60_000, maxStaleMs: CIVILIAN_ALERT_MAX_AGE_MS, basis: 'User-enabled worldwide risk-assessment query; bounded public API reads.' },
  { host: 'www.dwd.de', label: 'German Weather Service', minIntervalMs: 5 * 60_000, maxStaleMs: CIVILIAN_ALERT_MAX_AGE_MS, maxPer24h: 576, basis: 'Public CAP warning feed and linked message reads.' },
];
const HOME_FRONT: CivilianAlertSource = { id: 'il-home-front', name: 'Israel Home Front Command', coverage: 'Israel · official regional civil protection alerts', url: 'https://www.oref.org.il/heb/alerts-history', state: 'unavailable', kind: 'civilian', retrievedAt: null, unmapped: 0, count: 0, error: 'The official portal is linked here. Access to its alert history was restricted during verification; a documented, authorized machine-readable feed and alert-zone boundary source have not been verified.' };
const MAX_ROWS = 1000, MAX_VERTICES_PER_FEATURE = 30_000, MAX_VERTICES = 120_000, MAX_CAP_DOCUMENTS = 24, MAX_BODY = 8_000_000;
const text = (value: unknown, limit = 800) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
function time(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return null;
  const instant = Date.parse(value);
  if (!Number.isFinite(instant) || new Date(value.slice(0,10)).toISOString().slice(0,10) !== value.slice(0,10)) return null;
  return new Date(instant).toISOString();
}
// Never extend a bulletin's validity to the end of the event it describes.
function bulletinExpiry(expiry: unknown, end: unknown) {
  const deadline = time(expiry);
  if (!deadline || end == null) return deadline;
  const stop = time(end);
  return stop && (stop < deadline ? stop : deadline);
}
const publicUrl = (value: unknown, fallback: string) => { try { const url = new URL(String(value)); return url.protocol === 'https:' && !url.username && !url.password ? url.href : fallback; } catch { return fallback; } };
const position = (value: unknown): CivilianAlertPosition | null => Array.isArray(value) && value.length >= 2 && typeof value[0] === 'number' && Number.isFinite(value[0]) && Math.abs(value[0]) <= 180 && typeof value[1] === 'number' && Number.isFinite(value[1]) && Math.abs(value[1]) <= 90 ? [value[0], value[1]] : null;
const same = (a: CivilianAlertPosition, b: CivilianAlertPosition) => a[0] === b[0] && a[1] === b[1];
/** Only accept the geometry the authority actually sent. Reject incomplete rings and unknown geometry. */
export function checkedCivilianGeometry(value: unknown): CivilianAlertGeometry | null {
  const row = object(value); let vertices = 0;
  if (row.type === 'Point') { const p = position(row.coordinates); return p ? { type: 'Point', coordinates: p } : null; }
  const polygon = (rings: unknown): CivilianAlertPosition[][] | null => {
    if (!Array.isArray(rings) || !rings.length) return null;
    const result: CivilianAlertPosition[][] = [];
    for (const ring of rings) {
      if (!Array.isArray(ring) || ring.length < 4 || (vertices += ring.length) > MAX_VERTICES_PER_FEATURE) return null;
      const points = ring.map(position);
      if (points.some(p => !p)) return null;
      const checked = points as CivilianAlertPosition[];
      if (!same(checked[0], checked[checked.length - 1]) || new Set(checked.slice(0, -1).map(p => p.join(','))).size < 3) return null;
      result.push(checked);
    }
    return result;
  };
  if (row.type === 'Polygon') { const rings = polygon(row.coordinates); return rings ? { type: 'Polygon', coordinates: rings } : null; }
  if (row.type !== 'MultiPolygon' || !Array.isArray(row.coordinates) || !row.coordinates.length) return null;
  const polygons = row.coordinates.map(polygon);
  return polygons.every(Boolean) ? { type: 'MultiPolygon', coordinates: polygons as CivilianAlertPosition[][][] } : null;
}
const jurisdictions: Partial<Record<Definition['id'], [string, string]>> = {
  'us-nws': ['United States', 'USA'], 'ca-eccc': ['Canada', 'CAN'], 'de-dwd': ['Germany', 'DEU'],
  'nz-nema': ['New Zealand', 'NZL'], 'nz-metservice': ['New Zealand', 'NZL'],
};
function feature(source: Definition, key: string, geometry: CivilianAlertGeometry | null, properties: Omit<CivilianAlertFeature['properties'], 'id' | 'sourceId' | 'source'>): CivilianAlertFeature {
  const id = `${source.id}:${key}`;
  const [country, countryCode] = jurisdictions[source.id] ?? [];
  return { type: 'Feature', id, geometry, properties: { id, sourceId: source.id, source: source.name, authority: source.name, country, countryCode, kind: source.type === 'gdacs' ? 'hazard-assessment' : 'civilian', ...properties } };
}
const gdacsTime = (value: unknown) => time(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?$/.test(value) ? value + 'Z' : value);
const expired = (expiresAt: string | null, now: number) => expiresAt !== null && Date.parse(expiresAt) <= now;
function geoJsonRows(source: Definition, body: unknown, now: number) {
  const collection = object(body);
  if (collection.type !== 'FeatureCollection' || !Array.isArray(collection.features)) throw Error('Invalid official alert response.');
  const rows: CivilianAlertFeature[] = []; let partial = collection.features.length > MAX_ROWS || (typeof collection.numberMatched === 'number' && collection.numberMatched > collection.features.length);
  for (const raw of collection.features.slice(0, MAX_ROWS)) {
    const value = object(raw), p = object(value.properties);
    const key = source.type === 'gdacs' && typeof p.eventid === 'number' && Number.isSafeInteger(p.eventid) && typeof p.episodeid === 'number' && Number.isSafeInteger(p.episodeid) && /^[A-Z]{2}$/.test(text(p.eventtype))
      ? `${p.eventtype}:${p.eventid}:${p.episodeid}` : text(value.id || p.id || p['@id'], 600);
    if (!key || value.type !== 'Feature') { partial = true; continue; }
    if (source.type === 'nws') {
      if (text(p.status).toLowerCase() !== 'actual' || !['alert', 'update'].includes(text(p.messageType).toLowerCase())) continue;
      const expiresAt = bulletinExpiry(p.expires, p.ends);
      if (!expiresAt || !time(p.sent) || !time(p.effective)) { partial = true; continue; }
      if (expired(expiresAt, now)) continue;
      const title = text(p.event || p.headline); if (!title) { partial = true; continue; }
      rows.push(feature(source, key, checkedCivilianGeometry(value.geometry), { title, area: text(p.areaDesc, 3000), url: publicUrl(value.id || p['@id'], source.url), description: text(p.description, 6000), instruction: text(p.instruction, 4000), sentAt: time(p.sent), effectiveAt: time(p.effective), expiresAt, severity: text(p.severity) || null }));
    } else if (source.type === 'gdacs') {
      if (collection.features.length >= 100) partial = true;
      if (p.iscurrent !== true && p.iscurrent !== 'true') continue;
      const severity = text(p.alertlevel);
      if (!['Orange', 'Red'].includes(severity)) continue;
      const expiresAt = gdacsTime(p.todate), effectiveAt = gdacsTime(p.fromdate), sentAt = gdacsTime(p.datemodified);
      if (!expiresAt || !effectiveAt || !sentAt) { partial = true; continue; }
      if (expired(expiresAt, now)) continue;
      const title = text(p.name || p.eventname); if (!title) { partial = true; continue; }
      const geometry = checkedCivilianGeometry(value.geometry);
      const report = object(p.url).report;
      rows.push(feature(source, key, geometry, { title, area: text(p.country, 3000), url: publicUrl(report, source.url), description: text(p.description, 6000), sentAt, effectiveAt, expiresAt, severity, locationBasis: geometry?.type === 'Point' ? 'GDACS representative event point; not a warning-zone boundary' : 'GDACS estimated hazard geometry' }));
    } else {
      if (!['issued', 'continued'].includes(text(p.status_en).toLowerCase())) continue;
      const expiresAt = bulletinExpiry(p.expiration_datetime, p.event_end_datetime);
      if (!expiresAt || !time(p.publication_datetime) || !time(p.validity_datetime)) { partial = true; continue; }
      if (expired(expiresAt, now)) continue;
      const title = text(p.alert_name_en || p.alert_short_name_en); if (!title) { partial = true; continue; }
      rows.push(feature(source, key, checkedCivilianGeometry(value.geometry), { title, area: [text(p.feature_name_en), text(p.province)].filter(Boolean).join(', '), url: `https://api.weather.gc.ca/collections/weather-alerts/items/${encodeURIComponent(key)}?f=json`, description: text(p.alert_text_en, 6000), sentAt: time(p.publication_datetime), effectiveAt: time(p.validity_datetime), expiresAt, severity: text(p.risk_colour_en) || null }));
    }
  }
  return { rows, partial };
}

type ReadFeed = (url: string, request: FeedRequest, signal: AbortSignal) => Promise<FeedRead>;
const request = (json: boolean, maxBytes = MAX_BODY): FeedRequest => ({ timeoutMs: 9_000, maxBytes, ...(json ? { json: true } : {}), headers: { Accept: json ? 'application/geo+json, application/json' : 'application/xml, application/atom+xml, application/cap+xml, application/rss+xml', 'User-Agent': 'GodsEyeLocal/1.0 public research' } });
function answer(read: FeedRead, now: number) {
  if (read.state === 'upstream_error') throw Error(`The authority returned HTTP ${read.answer.status}.`);
  if (read.state === 'refused') throw Error(read.notice);
  if (read.answer.fetchedAt > now + 60_000 || now - read.answer.fetchedAt > CIVILIAN_ALERT_MAX_AGE_MS) throw Error('The official snapshot is too old.');
  return { body: read.answer.body, at: read.answer.fetchedAt, stale: read.state === 'stale' };
}
function xml(body: string) {
  if (/<!\s*(?:DOCTYPE|ENTITY)/i.test(body)) throw Error('Unsafe XML document.');
  return load(body, { xml: true }, false);
}
function linkedCapDocuments(source: Definition, body: string) {
  const $ = xml(body), feed = $('feed').first(), rss = $('rss > channel').first();
  if (!feed.length && !rss.length) throw Error('Invalid CAP index.');
  const entries = feed.length ? feed.children('entry') : rss.children('item');
  let partial = entries.length > MAX_CAP_DOCUMENTS; const links: string[] = [];
  // Keep a closed prefix of the newest documents. Never show an older message
  // when a newer withdrawal could be outside the budget, or split a timestamp tie.
  const ordered = entries.toArray().map(entry => ({
    entry, published: Date.parse($(entry).children('pubDate, updated, published').first().text()),
  }));
  let selected = ordered;
  if (partial) {
    if (ordered.some(item => !Number.isFinite(item.published))) throw Error('Cannot order the complete CAP index.');
    ordered.sort((a,b) => b.published - a.published);
    const cutoff = ordered[MAX_CAP_DOCUMENTS].published;
    selected = ordered.slice(0, MAX_CAP_DOCUMENTS).filter(item => item.published > cutoff);
    if (!selected.length) throw Error('The newest CAP group exceeds the read budget.');
  }
  for (const {entry} of selected) {
    const node = $(entry), cap = node.children('link').filter((_i, element) => $(element).attr('type') === 'application/cap+xml').first();
    const raw = cap.attr('href') || node.children('link').first().text().trim() || node.children('link').first().attr('href');
    try {
      const target = new URL(raw || '', source.endpoint), endpoint = new URL(source.endpoint);
      if (target.protocol !== 'https:' || target.origin !== endpoint.origin || target.username || target.password || target.href === endpoint.href) throw Error('External CAP link');
      // Links must be under the authority's CAP delivery endpoint; do not fetch arbitrary URLs from XML.
      const prefix = source.id === 'de-dwd' ? '/DWD/warnungen/cap-feed/' : source.id === 'nz-metservice' ? '/cap/' : '/';
      if (!target.pathname.startsWith(prefix)) throw Error('Unexpected CAP path');
      if (!links.includes(target.href)) links.push(target.href);
    } catch { throw Error('Cannot verify a linked CAP message.'); }
  }
  return { links, partial };
}
function capDocument(source: Definition, body: string, url: string, now: number) {
  const $ = xml(body), alert = $('alert').first();
  if (!alert.length || alert.attr('xmlns') !== 'urn:oasis:names:tc:emergency:cap:1.2') throw Error('Invalid CAP message.');
  const field = (key: string) => alert.children(key).first().text().trim();
  const identifier = field('identifier'), sender = field('sender'), sentAt = time(field('sent'));
  if (!identifier || !sender || !sentAt) throw Error('CAP identity is incomplete.');
  const references = field('references').split(/\s+/).filter(Boolean).map(reference => reference.split(','))
    .filter(parts => parts.length === 3 && time(parts[2])).map(parts => `${parts[0]},${parts[1]}`);
  const key = `${sender},${identifier}`;
  if (!['Actual','Exercise','System','Test','Draft'].includes(field('status')) ||
      !['Public','Restricted','Private'].includes(field('scope')) ||
      !['Alert','Update','Cancel','Ack','Error'].includes(field('msgType'))) throw Error('Unrecognized CAP envelope.');
  if (field('status') !== 'Actual' || field('scope') !== 'Public') return { key, references: [], row: null };
  if (['Update','Cancel'].includes(field('msgType')) &&
    (!references.length || references.length !== field('references').split(/\s+/).length || references.some(ref => ref.startsWith(',') || ref.endsWith(',')))) {
    throw Error('Unresolved CAP withdrawal or replacement.');
  }
  if (field('msgType') === 'Cancel') return { key, references, row: null };
  if (!['Alert', 'Update'].includes(field('msgType'))) return { key, references: [], row: null };
  const infos = alert.children('info'), info = infos.filter((_i, item) => $(item).children('language').first().text().toLowerCase().startsWith('en')).first();
  const selected = info.length ? info : infos.first();
  if (!selected.length) throw Error('CAP message has no public information.');
  const get = (name: string) => selected.children(name).first().text().trim();
  const title = text(get('headline') || get('event'));
  const expiresAt = time(get('expires')); if (!title || !expiresAt) throw Error('CAP message has no title or expiration.');
  if (expired(expiresAt, now)) return { key, references, row: null };
  const polygons: CivilianAlertPosition[][][] = [], descriptions: string[] = []; let invalid = false;
  const effective = get('effective');
  if (effective && !time(effective)) throw Error('Invalid CAP effective time.');
  for (const raw of selected.children('area').toArray()) {
    const area = $(raw); descriptions.push(text(area.children('areaDesc').first().text(), 1000));
    for (const polygon of area.children('polygon').toArray()) {
      const ring = $(polygon).text().trim().split(/\s+/).map(pair => {
        if (!/^[+-]?\d+(?:\.\d+)?,[+-]?\d+(?:\.\d+)?$/.test(pair)) return null;
        const [lat, lng] = pair.split(',').map(Number);
        return [lng, lat];
      });
      const checked = checkedCivilianGeometry({ type: 'Polygon', coordinates: [ring] });
      if (checked?.type === 'Polygon') polygons.push(checked.coordinates); else invalid = true;
    }
    // CAP circles/geocodes preserve their area text; no inferred polygon is generated.
    if (!area.children('polygon').length || area.children('circle').length) invalid = true;
  }
  const geometry = invalid ? null : polygons.length ? checkedCivilianGeometry({ type: 'MultiPolygon', coordinates: polygons }) : null;
  const row = feature(source, key, geometry, { title, area: descriptions.filter(Boolean).join('; ').slice(0, 3000), url: publicUrl(get('web'), url), description: text(get('description'), 6000), instruction: text(get('instruction'), 4000), sentAt, effectiveAt: time(get('effective')) || sentAt, expiresAt, severity: text(get('severity')) || null });
  return { key, references, row };
}
const vertices = (geometry: CivilianAlertGeometry | null) => !geometry ? 0 : geometry.type === 'Point' ? 1 : geometry.type === 'Polygon' ? geometry.coordinates.reduce((n, ring) => n + ring.length, 0) : geometry.coordinates.reduce((n, polygon) => n + polygon.reduce((size, ring) => size + ring.length, 0), 0);
async function readOne(source: Definition, read: ReadFeed, now: number, ownerSignal: AbortSignal): Promise<{ source: CivilianAlertSource; rows: CivilianAlertFeature[] }> {
  const signal = AbortSignal.any([ownerSignal, AbortSignal.timeout(15_000)]);
  const base = { id: source.id, name: source.name, coverage: source.coverage, url: source.url, kind: source.type === 'gdacs' ? 'hazard-assessment' as const : 'civilian' as const };
  try {
    const index = answer(await read(source.endpoint, request(source.type !== 'cap'), signal), now);
    let { at, stale } = index, partial = false, rows: CivilianAlertFeature[] = [];
    if (source.type !== 'cap') ({ rows, partial } = geoJsonRows(source, JSON.parse(index.body), now));
    else {
      const links = linkedCapDocuments(source, index.body); partial = links.partial;
      const docs: Array<ReturnType<typeof capDocument>> = [];
      // Bounded concurrency and one shared feed-cache read per authority URL.
      for (let start = 0; start < links.links.length; start += 3) {
        ownerSignal.throwIfAborted();
        signal.throwIfAborted();
        const chunk = await Promise.allSettled(links.links.slice(start, start + 3).map(async url => {
          const detail = answer(await read(url, request(false, 1_000_000), signal), now);
          at = Math.min(at, detail.at); stale ||= detail.stale;
          return capDocument(source, detail.body, url, now);
        }));
        // Any missing detail could withdraw a bulletin that was read successfully.
        for (const result of chunk) {
          if (result.status === 'rejected') throw Error('Incomplete CAP snapshot.');
          docs.push(result.value);
        }
      }
      if (links.links.length && !docs.length) throw Error('The authority alert messages could not be read.');
      const replaced = new Set(docs.flatMap(doc => doc.references));
      rows = docs.filter(doc => doc.row && !replaced.has(doc.key)).map(doc => doc.row!);
    }
    const unique = new Map(rows.map(row => [row.id, row])); rows = [...unique.values()];
    let total = 0;
    for (const row of rows) { const count = vertices(row.geometry); if (total + count > MAX_VERTICES) { row.geometry = null; partial = true; } else total += count; }
    return { source: { ...base, state: stale ? 'stale' : 'ready', retrievedAt: new Date(at).toISOString(), count: rows.length, unmapped: rows.filter(row => !row.geometry).length, ...(partial ? { partial: true, error: 'Some alert details or outlines exceed the bounded source read or were unavailable.' } : {}) }, rows };
  } catch (error) {
    if (ownerSignal.aborted) throw error;
    return { source: { ...base, state: 'unavailable', retrievedAt: null, count: 0, unmapped: 0, error: 'Official feed unavailable or invalid.' }, rows: [] };
  }
}
type AdditionalReader = (signal: AbortSignal) => Promise<{source: CivilianAlertSource; rows: CivilianAlertFeature[]}>;
export async function readCivilianAlerts(read: ReadFeed, signal: AbortSignal, now = Date.now(), additional?: AdditionalReader): Promise<CivilianAlertSnapshot> {
  const requests = SOURCE_DEFINITIONS.map(source => readOne(source, read, now, signal));
  if (additional) requests.push(additional(signal));
  const results = await Promise.all(requests);
  signal.throwIfAborted();
  return { retrievedAt: new Date(now).toISOString(), sources: [...results.map(result => result.source), HOME_FRONT], alerts: { type: 'FeatureCollection', features: results.flatMap(result => result.rows) } };
}
export function registerCivilianAlertRoutes(app: Express, requireRead: RequestHandler, read: ReadFeed, additional: AdditionalReader) {
  app.get(ALERT_DIRECTORY_PATH, requireRead, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const result = await read('https://severeweather.wmo.int/json/sources.json', request(true, 1_000_000), lifetime.signal);
      if (result.state === 'refused' || result.state === 'upstream_error') throw Error('Directory unavailable');
      const entries = parseAuthorityDirectory(JSON.parse(result.answer.body));
      if (!entries.length) throw Error('Directory empty');
      if (!lifetime.signal.aborted) res.set('Cache-Control', 'no-store').json({entries, retrievedAt: result.answer.fetchedAt});
    } catch { if (!lifetime.signal.aborted) res.status(502).json({error:'Authority directory unavailable.'}); }
    finally { lifetime.dispose(); }
  });
  app.get(CIVILIAN_ALERT_PATH, requireRead, async (req, res) => {
    const lifetime = createHttpRequestLifetime(req, res);
    try {
      const result = await readCivilianAlerts(read, lifetime.signal, Date.now(), additional);
      if (!lifetime.signal.aborted) res.set('Cache-Control', 'no-store').json(result);
    } catch { if (!lifetime.signal.aborted) res.status(502).json({ error: 'Civilian alerts unavailable.' }); }
    finally { lifetime.dispose(); }
  });
}
