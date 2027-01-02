import { createHash } from 'node:crypto';
import { ADSB_ATTRIBUTION, checkedPosition, positionTime, sampleArea } from '../../contracts/aircraftObservation';
import { distanceKm, type LiveMapRequest, type LiveMapSource, type LiveRead, type LiveRow } from '../../../../platform/live-sources/server/liveSources';
import { normalizeEonetEvents, type EonetEvent } from '../../runtime/geographic-data/eonet';
import type { OutageSnapshot } from '../internetOutages';
import type { FeedRead, FeedRequest } from '../proxiedFeedCache';
import { queryPointLayer, type PointColumns } from '../datasets/pointLayers';

/** World Map's layers as live sources for every AI surface (owner, 26 Dec 2026). They read through the map's own feed
 * cache, so a question and an open map share one read and one daily allowance. Positions are what a transponder sent:
 * nothing is estimated, and an empty layer is not a proof of absence. */
export interface MapLiveDeps {
  /** proxiedFeedCache.ts: one read per address and interval, with the provider's daily limit. */
  feed(url: string, request: FeedRequest, signal: AbortSignal): Promise<FeedRead>;
  json(url: string, signal: AbortSignal): Promise<unknown>;
  text(url: string, signal: AbortSignal): Promise<string>;
  outages(): Promise<OutageSnapshot>;
  points(id: 'conflict-events' | 'airports' | 'power-plants'): Promise<{ columns: PointColumns; text(rows: number[]): Array<{ id?: string | null; label?: string | null; country?: string | null; region?: string | null; detail?: Record<string, string | number | null> | string | null }> } | null>;
  ships?(at: LiveMapRequest, signal: AbortSignal): Promise<LiveRead>;
  firesKey(): string | null;
}
const HEADERS = { 'User-Agent': 'GodsEyeLocal/1.0 public research', Accept: 'application/json' };
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : undefined;
const round = (value: number, step = 1) => Math.round(value / step) * step;
const near = <T extends { lat: number; lng: number }>(rows: T[], at: LiveMapRequest, radiusKm = at.radiusKm) =>
  rows.map(row => ({ row, km: distanceKm(at, row) })).filter(item => item.km <= radiusKm).sort((a, b) => a.km - b.km);
const boxOf = ({ lat, lng, radiusKm }: LiveMapRequest) => {
  const high = Math.min(90, radiusKm / 111), wide = Math.min(180, radiusKm / (111 * Math.max(0.05, Math.cos(lat * Math.PI / 180)))), turn = (value: number) => ((value + 540) % 360) - 180;
  return { south: Math.max(-90, lat - high), north: Math.min(90, lat + high), west: wide >= 180 ? -180 : turn(lng - wide), east: wide >= 180 ? 180 : turn(lng + wide) };
};
const counted = (values: string[], most = 8) => { const all = new Map<string, number>(); for (const value of values) all.set(value, (all.get(value) || 0) + 1); return [...all].sort((a, b) => b[1] - a[1]).slice(0, most).map(([value, count]) => `${count} × ${value}`).join(', '); };

interface Plane { hex: string; lat: number; lng: number; military: boolean; row: LiveRow }
/** ADSB.lol rows with a position. `dbFlags` bit 1 is its own mark for a military airframe. */
export function planesFrom(payload: unknown, military = false): Plane[] {
  const body = payload as { ac?: unknown[]; now?: unknown }, now = number(body?.now) ?? null;
  if (!Array.isArray(body?.ac)) throw Error('The aircraft feed answered without a list.');
  return body.ac.flatMap((value): Plane[] => {
    const plane = value as Record<string, unknown>, lat = number(plane?.lat), lng = number(plane?.lon);
    if (lat === undefined || lng === undefined || typeof plane?.hex !== 'string' || !checkedPosition(plane.hex, lat, lng)) return [];
    const hex = plane.hex.trim();
    const flight = String(plane.flight || '').trim(), type = String(plane.desc || plane.t || 'type not known'), height = plane.alt_baro === 'ground' ? 0 : number(plane.alt_baro) ?? number(plane.alt_geom), observed = positionTime(now, plane.seen_pos), own = military || (Number(plane.dbFlags) & 1) === 1;
    return [{ hex, lat, lng, military: own, row: { id: `aircraft:${hex}`, title: `${flight || String(plane.r || plane.hex)}, ${type}`, lat, lng, url: `https://globe.adsb.lol/?icao=${encodeURIComponent(hex)}`, ...(observed === null ? {} : { date: new Date(observed).toISOString() }),
      facts: { attribution: ADSB_ATTRIBUTION, ...(plane.t ? { type: String(plane.t) } : {}), ...(plane.r ? { registration: String(plane.r) } : {}), ...(plane.ownOp ? { operator: String(plane.ownOp) } : {}), ...(height === undefined ? {} : { altitudeFt: height }), ...(number(plane.gs) === undefined ? {} : { speedKt: round(Number(plane.gs)) }), ...(number(plane.track) === undefined ? {} : { headingDeg: round(Number(plane.track)) }), ...(plane.squawk ? { squawk: String(plane.squawk) } : {}), ...(plane.emergency && plane.emergency !== 'none' ? { emergency: String(plane.emergency) } : {}), ...(own ? { military: true } : {}) } } }];
  });
}

export function mapLiveSources(deps: MapLiveDeps): LiveMapSource[] {
  const feed = async (url: string, signal: AbortSignal, maxBytes = 5_000_000) => {
    const read = await deps.feed(url, { headers: HEADERS, timeoutMs: 9_000, maxBytes, json: true }, signal);
    if (read.state === 'refused') throw Error(read.notice);
    if (read.state === 'upstream_error') throw Error(`The provider answered ${read.answer.status}.`);
    return {      payload: JSON.parse(read.answer.body) as unknown, at: read.answer.fetchedAt,
      receipt: { acquiredAt: new Date(read.answer.fetchedAt).toISOString(), freshness: read.state, nextReadAt: new Date(read.nextReadAt).toISOString() }, notice: read.notice    };
  };
  const age = (at: number, now: number) => now - at > 90_000 ? ` Read ${Math.round((now - at) / 60_000)} min ago.` : '';
  const layer = (id: string, label: string, covers: string, read: LiveMapSource['read'], missing?: () => string | null, accessKey?: () => string | null): LiveMapSource => ({ id, kind: 'map', label, covers, read, ...(missing ? { missing } : {}), ...(accessKey ? { accessKey } : {}) });
  const shown = (planes: Plane[], at: LiveMapRequest, radius: number, limit: number): LiveRow[] => near(planes, at, radius).slice(0, limit).map(({ row, km }) => ({ ...row.row, facts: { ...row.row.facts, kmAway: round(km) } }));
  return [
    layer('military_aircraft', 'Military aircraft', 'public position reports flagged as military by ADSB.lol, with type, height and heading when available', async (at, signal): Promise<LiveRead> => {
      const { payload, at: readAt, receipt, notice } = await feed('https://api.adsb.lol/v2/mil', signal), all = planesFrom(payload, true), inside = near(all, at);
      return { ...receipt, coverage: { state: 'partial' }, rows: shown(all, at, at.radiusKm, at.limit), total: inside.length, note: `${inside.length} of ${all.length} military aircraft reported by ADSB.lol are inside ${at.radiusKm} km${inside.length ? `: ${counted(inside.map(item => String(item.row.row.facts?.type || 'not known')))}` : ''}. ${ADSB_ATTRIBUTION}. The provider flag is unverified. Coverage is partial. Read ${new Date(readAt).toISOString()}.${age(readAt, at.now)}${notice ? ' ' + notice : ''}` };
    }),
    layer('aircraft', 'All aircraft', 'public aircraft reports in a regional sample, including provider flags and reported emergency codes', async (at, signal) => {
      // Whole half degrees, so that questions about one place share one read of the provider's daily allowance.
      const region = `${round(at.lat, 0.5)}/${round(at.lng, 0.5)}`;
      const { payload, at: readAt, receipt, notice } = await feed(`https://api.adsb.lol/v2/point/${region}/250`, signal);
      const radius = Math.min(at.radiusKm, 463), all = planesFrom(payload), inside = near(all, at, radius);
      const first = inside.filter(({ row }) => row.row.facts?.emergency || /^7[567]00$/.test(String(row.row.facts?.squawk || ''))), rest = inside.filter(item => !first.includes(item));
      return {        ...receipt, coverage: { state: 'partial' }, rows: [...first, ...rest].slice(0, Math.min(at.limit, 15)).map(({ row, km }) => ({ ...row.row, facts: { ...row.row.facts, kmAway: round(km) } })), total: inside.length,
        note: `${inside.length} aircraft reported within ${radius} km of the requested point, ${inside.filter(({ row }) => row.military).length} of them military, ${first.length} with an emergency code. Partial sample from ${ADSB_ATTRIBUTION}, ${sampleArea(region)}. Military flags are unverified. Read ${new Date(readAt).toISOString()}. Types: ${counted(inside.map(({ row }) => String(row.row.facts?.type || 'not known'))) || 'none'}.${age(readAt, at.now)}${notice ? ' ' + notice : ''}`       };
    }),
    { ...layer('ships', 'Ships', 'Fintraffic AIS position reports around the Finnish coast and Baltic Sea',
      deps.ships || (async () => ({rows: []})), () => deps.ships ? null : 'There is no source for ship positions connected.'),
      recheckAccess: true },
    layer('airspace', 'US airspace limits', 'temporary flight restrictions that the US aviation agency has in force', async ({ limit }, signal) => {
      const body = await deps.json('https://tfr.faa.gov/tfrapi/exportTfrList', signal), rows = Array.isArray(body) ? body as Array<Record<string, unknown>> : [];
      return { total: rows.length, note: 'The whole United States, without coordinates: compare the state and the description with the place. Limits that other countries or the military publish are not here.', rows: rows.slice(0, Math.max(limit, 40)).map(row => ({ id: `tfr:${row.notam_id}`, title: `${row.type || 'Restriction'}: ${row.description || ''}`, url: 'https://tfr.faa.gov/', facts: { notam: String(row.notam_id || ''), state: String(row.state || ''), centre: String(row.facility || ''), created: String(row.creation_date || '') } })) };
    }),
    layer('outages', 'Internet outages', 'internet outages of the last seven days by country', async at => {
      const read = await deps.outages();
      const rows = read.events.flatMap((event): LiveRow[] => event.countries.flatMap(country => {
        const anchor = read.anchors[country];
        if (!anchor || distanceKm(at, anchor) > Math.max(at.radiusKm, 600)) return [];
        const detected = event.source === 'ioda';
        return [{ id: `outage:${event.id}:${country}`, title: detected ? `IODA outage signal in ${country}` : `Cloudflare Radar outage report in ${country}`,
          text: [event.cause, event.description].filter(Boolean).join('. ') || undefined, date: event.start,
          url: event.link || read.sources.find(source => source.id === event.source)?.url,
          lat: anchor.lat, lng: anchor.lng, facts: { source: event.source, ongoing: !event.end, ...(event.end ? { ended: event.end } : {}) } }];
      }));
      const silent = read.sources.filter(source => source.state !== 'ready').map(source => source.name);
      return {         rows: rows.slice(0, at.limit), total: rows.length, coverage: { state: silent.length ? 'partial' : 'unknown', requested: read.sources.length, answered: read.sources.length - silent.length },
        ...(Number.isFinite(Date.parse(read.retrievedAt)) ? { acquiredAt: read.retrievedAt } : {}), note: `Placed at the country, not at the town. Sampled within ${Math.max(at.radiusKm, 600)} km.${silent.length ? ` Not read: ${silent.join(', ')}.` : ''}`       };
    }),
    layer('earthquakes', 'Earthquakes', 'earthquakes of the last day, any size', async (at, signal) => {
      const { payload, receipt, notice } = await feed('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson', signal);
      const rows = ((payload as { features?: any[] })?.features || []).flatMap(row => { const [lng, lat, depth] = row?.geometry?.coordinates || []; return number(lat) === undefined || number(lng) === undefined ? [] : [{ lat, lng, depth, row }]; }), inside = near(rows, at);
      return { ...receipt, ...(notice ? { note: notice } : {}), total: inside.length, rows: inside.slice(0, at.limit).map(({ row: { lat, lng, depth, row }, km }) => ({ id: `quake:${row.id}`, title: String(row.properties?.title || 'Earthquake'), url: String(row.properties?.url || 'https://earthquake.usgs.gov/'), date: new Date(Number(row.properties?.time) || 0).toISOString(), lat, lng, facts: { ...(number(row.properties?.mag) === undefined ? {} : { magnitude: row.properties.mag }), ...(number(depth) === undefined ? {} : { depthKm: depth }), kmAway: round(km) } })) };
    }),
    layer('natural_events', 'Natural events', 'open storms, wildfires, volcanoes, floods and ice', async (at, signal) => {
      const { payload, receipt, notice } = await feed('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=100', signal);
      const inside=near(normalizeEonetEvents(((payload as {events?:EonetEvent[]})?.events||[])),at,Math.max(at.radiusKm,300));
      return {...receipt,coverage:{state:'partial'},note:['Up to 100 open natural events from NASA EONET; storm listings are not official weather alert classifications. Area locations are approximate.',notice].filter(Boolean).join(' '),
        total:inside.length,rows:inside.slice(0,at.limit).map(({row,km})=>({id:`event:${row.id}`,title:row.title,lat:row.lat,lng:row.lng,
          ...(row.latestDate?{date:row.latestDate}:{}),url:row.url||'https://eonet.gsfc.nasa.gov/',facts:{kind:row.categoryTitle,status:row.status,
            position:row.geometryType==='Point'?'reported point':'representative area location',kmAway:round(km)}}))};
    }),
    layer('fires', 'Fires', 'heat that a satellite saw on the ground in the last day: fires, and sometimes strikes or flares', async (at, signal) => {
      const box = boxOf(at), west = Math.min(box.west, box.east), east = Math.max(box.west, box.east);
      const csv = await deps.text(`https://firms.modaps.eosdis.nasa.gov/api/area/csv/${encodeURIComponent(deps.firesKey()!)}/VIIRS_SNPP_NRT/${[west, box.south, east, box.north].map(value => value.toFixed(2)).join(',')}/1`, signal), [head, ...lines] = csv.trim().split(/\r?\n/), names = (head || '').split(',');
      if (!names.includes('latitude')) throw Error('The fire feed answered without a table.');
      const rows = lines.map(line => Object.fromEntries(line.split(',').map((value, index) => [names[index], value]))).map(row => ({ ...row, lat: Number(row.latitude), lng: Number(row.longitude) }) as Record<string, string> & { lat: number; lng: number }), inside = near(rows, at).sort((a, b) => Number(b.row.frp) - Number(a.row.frp));
      return { total: inside.length, note: 'Strongest first. A heat point is not proof of an attack.', rows: inside.slice(0, at.limit).map(({ row, km }) => ({ id: `fire:${row.acq_date}:${row.acq_time}:${row.latitude}:${row.longitude}`, title: 'Heat on the ground', lat: row.lat, lng: row.lng, date: `${row.acq_date}T${String(row.acq_time || '0').padStart(4, '0').replace(/(\d\d)(\d\d)/, '$1:$2')}:00Z`, url: `https://firms.modaps.eosdis.nasa.gov/map/#d:24hrs;@${row.lng},${row.lat},10z`, facts: { powerMw: Number(row.frp) || 0, certainty: String(row.confidence || ''), kmAway: round(km) } })) };
    }, () => deps.firesKey() ? null : 'The free NASA fires key is not set. The user can add it in the setup checklist.',
      () => { const key = deps.firesKey(); return key ? createHash('sha256').update(key).digest('hex') : null; }),
    layer('weather', 'Weather', 'the weather at the place now', async ({ lat, lng }, signal) => {
      const body = await deps.json(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lng.toFixed(2)}&current=temperature_2m,precipitation,cloud_cover,visibility,wind_speed_10m,wind_direction_10m&timezone=UTC`, signal) as { current?: Record<string, unknown> }, now = body?.current;
      if (!now) throw Error('The weather service answered without values.');
      const fact = (name: string, key: string) => number(now[key]) === undefined ? {} : { [name]: Number(now[key]) };
      return { rows: [{ id: `weather:${lat.toFixed(1)}:${lng.toFixed(1)}`, title: 'Weather now', lat, lng, date: typeof now.time === 'string' ? `${now.time}:00Z` : undefined, url: 'https://open-meteo.com/', facts: { ...fact('temperatureC', 'temperature_2m'), ...fact('rainMm', 'precipitation'), ...fact('cloudPercent', 'cloud_cover'), ...fact('visibilityM', 'visibility'), ...fact('windKmh', 'wind_speed_10m'), ...fact('windFromDeg', 'wind_direction_10m') } }] };
    }),
    layer('conflict_history', 'Armed conflict history', 'recorded deadly events of the last two years in the published data; not news of today', async at => {
      const points = await deps.points('conflict-events');
      if (!points) throw Error('This dataset is not on this computer yet; World Map gets it in the background.');
      let last = 0; for (let index = 0; index < points.columns.count; index++) last = Math.max(last, points.columns.year[index]);
      return pointRows(points, at, 'conflict', { yearFrom: last ? last - 1 : undefined }, `The data ends in ${last}. The size is the number of deaths in the source's best estimate.`);
    }),
    layer('sites', 'Airports and power plants', 'the largest airports and power plants near the place', async at => {
      const reads = await Promise.all((['airports', 'power-plants'] as const).map(async id => { const points = await deps.points(id); return points ? pointRows(points, { ...at, limit: Math.ceil(at.limit / 2) }, id) : null; }));
      if (!reads.some(Boolean)) throw Error('These datasets are not on this computer yet; World Map gets them in the background.');
      return { coverage: { state: reads.every(Boolean) ? 'unknown' : 'partial', requested: reads.length, answered: reads.filter(Boolean).length }, rows: reads.flatMap(read => read?.rows || []), total: reads.reduce((sum, read) => sum + (read?.total || 0), 0), note: 'Largest first.' };
    }),
  ];
}
const detailOf = (detail: Record<string, string | number | null> | string | null | undefined): { text?: string } => { const text = !detail ? '' : typeof detail === 'string' ? detail : Object.entries(detail).filter(([, value]) => value !== null && value !== '').map(([name, value]) => `${name}: ${value}`).join(', '); return text ? { text: text.slice(0, 400) } : {}; };
function pointRows(points: NonNullable<Awaited<ReturnType<MapLiveDeps['points']>>>, at: LiveMapRequest, id: string, options: { yearFrom?: number } = {}, note?: string): LiveRead {
  const { columns } = points, { inBox, rows } = queryPointLayer(columns, boxOf(at), { limit: at.limit, ...options }), texts = points.text(rows);
  return { total: inBox, ...(note ? { note } : {}), rows: rows.map((index, order) => ({ id: `${id}:${texts[order].id ?? index}`, title: texts[order].label || 'No name', ...detailOf(texts[order].detail), lat: round(columns.lat[index], 0.001), lng: round(columns.lng[index], 0.001),
    facts: { kind: columns.kinds[columns.kind[index]], ...(Number.isNaN(columns.size[index]) ? {} : { [columns.sizeUnit || 'size']: round(columns.size[index], 0.1) }), ...(columns.year[index] ? { year: columns.year[index] } : {}), ...(texts[order].country ? { country: String(texts[order].country) } : {}), kmAway: round(distanceKm(at, { lat: columns.lat[index], lng: columns.lng[index] })) } })) };
}
