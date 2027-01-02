import { describeSample } from '../contracts/aircraftObservation';
import type { MapResearchPoint } from '../../../shared/mapResearch';

/** The live layers' records as Ask Map reads them (owner, 29 Nov 2026: full data richness, nothing lost on the way). Each
 * record keeps its publisher, the publisher's own values and its time. A time is given only where it is the event's:
 * when an earthquake struck, an outage began, a satellite saw the fire. An aircraft's position time is not an event, so
 * it is in the summary. A camera or a blocklist entry has no time. */

type Row = Record<string, any>;
type Detail = { title?: string; summary?: string; source: string; date?: string | null; approximate?: boolean };

const iso = (value: unknown) => { const time = typeof value === 'number' ? value : typeof value === 'string' && value ? Date.parse(value) : NaN; return Number.isFinite(time) && Math.abs(time) < 8.64e15 ? new Date(time).toISOString() : null; };
const number = (value: unknown, unit: string, digits = 0) => typeof value === 'number' && Number.isFinite(value) ? `${value.toLocaleString('en-US', { maximumFractionDigits: digits })} ${unit}`.trim() : '';
const sentence = (parts: ReadonlyArray<string | false | null | undefined>) => { const text = parts.filter(Boolean).join('; '); return text ? `${text[0].toUpperCase()}${text.slice(1)}.` : ''; };
/** FIRMS gives the UTC day and the time as HHMM without its leading zeros ("42" is 00:42). */
export function fireTime(row: Row): string | null {
  const clock = String(row.acqTime ?? '').replace(':', '').padStart(4, '0');
  return /^\d{4}-\d{2}-\d{2}$/.test(String(row.acqDate || '')) && row.acqTime !== '' && row.acqTime != null && /^([01]\d|2[0-3])[0-5]\d$/.test(clock) ? iso(`${row.acqDate}T${clock.slice(0, 2)}:${clock.slice(2)}:00Z`) : null;
}
const OUTAGE_SOURCE: Record<string, string> = { 'cloudflare-radar': 'Cloudflare Radar', ioda: 'IODA' };

const DETAIL: Record<string, (row: Row) => Detail> = {
  earthquakes: row => ({ source: 'USGS', date: iso(row.timestamp), summary: sentence([typeof row.mag === 'number' ? `magnitude ${row.mag}` : 'magnitude not reported', 'USGS past-day feed']) }),
  threats: row => {
    const magnitude = row.reportedAt != null ? row.magnitude : row.latestMagnitude;
    return { source: 'NASA EONET', date: iso(row.reportedAt ?? row.latestDate), approximate: Boolean(row.positionApproximate), summary: sentence([
      (row.categoryTitle || row.category) && `category: ${row.categoryTitle || row.category}`,
      typeof magnitude?.value === 'number' && `${magnitude.value} ${magnitude.unit || ''}`.trim(),
      row.status && `NASA EONET listing status: ${row.status}`,
      'reported natural event, no official watch or warning classification',
    ]) };
  },
  stormAlerts: row => ({source:'US National Weather Service',date:iso(row.sent),approximate:true,summary:sentence([
    row.title,row.area,row.severity,row.certainty,row.urgency,iso(row.validUntil)&&`expires ${iso(row.validUntil)}`,
    'area warning or watch; coordinate marks the published boundary',iso(row.fetchedAt)&&`provider snapshot ${iso(row.fetchedAt)}`,
  ])}),
  firms: row => ({ source: 'NASA FIRMS', date: fireTime(row), summary: sentence(['satellite fire detection, not a ground report', `confidence: ${row.confidence || 'not given'}`, Number.isFinite(Number(row.frp)) && row.frp !== '' && row.frp != null && `radiative power ${Number(row.frp)} MW`, row.satellite && `satellite ${row.satellite}`]) }),
  cyberC2: row => ({ source: 'Feodo Tracker (abuse.ch)', approximate: true, summary: sentence([row.families?.length ? `families: ${row.families.slice(0, 8).join(', ')}` : '', 'a blocklist entry, not an observed attack', 'placed at the country']) }),
  worldOutages: row => {
    const events: Row[] = Array.isArray(row.events) ? row.events : [], starts = events.map(event => iso(event.start)).filter((value): value is string => Boolean(value)).sort();
    return { source: [...new Set(events.map(event => OUTAGE_SOURCE[event.source] || event.source).filter(Boolean))].join(', ') || 'Internet outages', date: starts.at(-1) ?? null, approximate: true,
      summary: sentence([row.causes?.length ? `reported causes: ${row.causes.map((cause: string) => String(cause).replace(/_/g, ' ').toLowerCase()).slice(0, 6).join(', ')}` : 'cause not reported', typeof row.ongoing === 'number' && `${row.ongoing} ongoing`, 'placed at the country']) };
  },
  aviation: row => aircraft(row, row.provider === 'ADSB.lol' ? 'ADSB.lol (regional)' : 'OpenSky'), milAviation: row => aircraft(row, 'ADSB.lol'),
  cctv: () => ({ source: 'Transport for London' }), txdot: () => ({ source: 'Texas Department of Transportation' }),
  satellites: row => ({ source: 'CelesTrak orbital elements', summary: sentence(['calculated orbital position', number(row.altitudeKm, 'km altitude')]) }),
};
function aircraft(row: Row, source: string): Detail {
  const at = iso(row.positionAt);
  return { source, summary: sentence([row.desc, row.country && `registered in ${row.country}`, number(row.alt, 'm altitude'), number(row.velocity, source === 'ADSB.lol' ? 'knots' : 'm/s'), number(row.heading, 'degrees heading'), at && `position received ${at}`, row.sample && describeSample(row.sample)]) };
}

type View = { active: Readonly<Record<string, boolean>>; publicScope: ReadonlyMap<string, string>; replay: boolean; near?: (lat: number, lng: number) => boolean };

/** The source family owns the stable ID. A switch can change which group shows a camera
 * without changing the camera or invalidating the operator's existing map citation. */
export function mapResearchRows(family: string, rows: readonly Row[], view?: View): MapResearchPoint[] {
  if (view?.replay && family==='stormAlerts')return [];
  if (view && family !== 'publicTrafficCams' && family !== 'satellites' && !view.active[family]) return [];
  return rows.flatMap((row, index) => {
    const layerId: string = family === 'publicTrafficCams' && view ? view.publicScope.get(row.provider) || ''
      : family === 'satellites' ? row.layerId || family : family;
    if (!layerId || (view && !view.active[layerId])) return [];
    const lat = Number(row.lat ?? row.latitude ?? row.center?.lat), lng = Number(row.lng ?? row.lon ?? row.longitude ?? row.center?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return [];
    if (view?.near && !view.near(lat, lng)) return [];
    const camera = family === 'publicTrafficCams' || family === 'austinMobilityCams';
    const replayEvent = view?.replay && family === 'threats';
    const detail: Detail = DETAIL[family]?.(replayEvent ? { ...row, status: undefined } : row) ?? { source: row.source || layerId };
    const source = camera ? row.providerLabel || row.source || row.provider || layerId : detail.source;
    const url = row.url || row.link, id = row.id ?? row.icd_Id ?? row.hex ?? row.icao24 ?? row.noradId ?? index;
    return [{ id: `${family}:${id}`.slice(0, 256), title: String(detail.title || row.title || row.name || row.callsign || layerId).slice(0, 400),
      summary: String((family === 'stormAlerts' ? detail.summary : family === 'threats' ? [detail.summary,!replayEvent&&row.description].filter(Boolean).join(' ') : row.summary || row.description || detail.summary) || '').slice(0, 1200), lat, lng, layerId, source: String(source).slice(0, 200),
      ...(typeof url === 'string' && /^https?:\/\//i.test(url) && url.length <= 4000 ? { url } : {}), ...(detail.date ? { date: detail.date } : {}), ...(detail.approximate ? { approximate: true } : {}) }];
  });
}

/** Read only when Ask Map captures a view. The caller supplies its time-filtered records
 * before drawing limits, including only the current group of each retained camera. */
export function mapSensorPoints(view: View, groups: Readonly<Record<string, readonly Row[]>>) {
  return Object.entries(groups).flatMap(([id, rows]) => mapResearchRows(id, rows, view));
}

/** Whether a dated record belongs in a list of what is new: every story and reported event, but not each small
 * earthquake (a day has hundreds under magnitude 4) and not each satellite fire detection. Those stay counted, on the
 * map and in the timeline. */
export function isSignalPoint(point: Pick<MapResearchPoint, 'layerId' | 'title' | 'summary'>): boolean {
  if (point.layerId === 'firms') return false;
  if (point.layerId !== 'earthquakes') return true;
  const magnitude = Number(/^magnitude (-?\d+(?:\.\d+)?)/i.exec(point.summary || '')?.[1] ?? /^M\s*(-?\d+(?:\.\d+)?)/i.exec(point.title)?.[1]);
  return magnitude >= 4;
}
