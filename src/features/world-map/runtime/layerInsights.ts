/** Layer insight (owner, 29 Nov 2026: Data layers "needs more visuals, more media, more richness"; when a layer is
 * turned on, its row expands into a deep view of that layer). Every figure, bar and item here is computed from the
 * records the layer already loaded for the map: nothing is fetched, estimated or filled in. A count is "loaded", not
 * the provider's whole coverage, and each insight says what it counted. Items carry the same detail the map marker
 * opens, so choosing one is the same as clicking it on the globe. */
import {stormAlertColor,stormAlertMarkerInfo,NWS_STORM_ALERT_MAX_AGE_MS,type StormAlert,type StormAlertSnapshot} from './stormAlerts';
import { naturalEventMarkerInfo } from './naturalEventProjection';
import { fireConfidence, fireFacts } from '../../../shared/fireFacts';
import { newsPointRecordedDate } from './recordedNewsDate';

export type InsightBar = { label: string; value: number; tone?: string; aggregate?: boolean };
export type InsightItem = { id: string; title: string; detail?: string; image?: string; sourceUrl?:string; info: Record<string, unknown> };
export type LayerInsight = {
  figures: Array<{ label: string; value: string }>;
  facts?: Array<{ label: string; value: string }>;
  presentation?: 'news' | 'camera';
  bars?: { title: string; rows: InsightBar[]; unit?: string };
  legend?: Array<{ color: string; label: string; shape?: 'dashed' | 'point' }>;
  cities?: import('./cityModels').ModelCity[];
  items?: InsightItem[];
  itemsTitle?: string;
  itemsPageSize?:number;
  alerts?: import('./civilianAlertDisplay').AlertControls;
  agencies?: { name: string; detail: string; url?: string }[];
  /** Pictures that help (camera stills, story photos); only where the records carry them. */
  media?: InsightItem[];
  note: string;
};

/** A reported number, or NaN when the provider gave none (Number(null) would be 0, a false value). */
const num = (value: unknown) => value === null || value === undefined || value === '' ? Number.NaN : Number(value);
const fmt = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: value < 10 ? 1 : 0 });
const ago = (at: number, now: number) => { const minutes = Math.max(0, Math.round((now - at) / 60_000)); return minutes < 60 ? `${minutes} min ago` : minutes < 2880 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} d ago`; };

/** Counts per value, largest first, at most `limit` rows plus "Other" for the rest. */
export function countBy<T>(rows: readonly T[], key: (row: T) => string | null | undefined, limit = 6): InsightBar[] {
  const counts = new Map<string, number>();
  for (const row of rows) { const value = key(row); if (value) counts.set(value, (counts.get(value) || 0) + 1); }
  const sorted = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const top = sorted.slice(0, limit).map(([label, value]) => ({ label, value }));
  const rest = sorted.slice(limit).reduce((sum, [, value]) => sum + value, 0);
  return rest ? [...top, { label: 'Other', value: rest, aggregate: true }] : top;
}
/** Counts in ordered bins: `edges` are the lower bounds; a value below the first edge is not counted. */
export function binBy(values: readonly number[], edges: readonly number[], labels: readonly string[]): InsightBar[] {
  const bins = labels.map(label => ({ label, value: 0 }));
  for (const value of values) { if (!Number.isFinite(value)) continue; let index = -1; for (let i = 0; i < edges.length; i++) if (value >= edges[i]) index = i; if (index >= 0) bins[index].value++; }
  return bins;
}

export function quakeInsight(rows: readonly any[], now = Date.now()): LayerInsight {
  const mags = rows.map(row => num(row.mag)).filter(Number.isFinite);
  const strongest = [...rows].filter(row => Number.isFinite(num(row.mag))).sort((a, b) => num(b.mag) - num(a.mag)).slice(0, 4);
  return {
    figures: [{ label: 'Earthquakes, past day', value: fmt(rows.length) }, { label: 'Strongest', value: mags.length ? `M ${Math.max(...mags).toFixed(1)}` : '—' }, { label: 'M 4.5 or more', value: fmt(mags.filter(mag => mag >= 4.5).length) }],
    bars: { title: 'By magnitude', rows: binBy(mags, [-2, 2, 3, 4, 5, 6], ['under 2', '2–3', '3–4', '4–5', '5–6', '6+']) },
    itemsTitle: 'Strongest', items: strongest.map(row => ({ id: String(row.id), title: row.title || 'Earthquake', detail: [`M ${Number(row.mag).toFixed(1)}`, typeof row.timestamp === 'number' ? ago(row.timestamp, now) : ''].filter(Boolean).join(' · '),
      info: { name: row.title, lat: row.lat, lng: row.lng, summary: `Magnitude: ${row.mag ?? 'not reported'}`, spots: ['Earthquake'], url: row.url } })),
    note: 'USGS past-day feed as loaded for the map.' };
}

export function naturalEventInsight(rows: readonly any[]): LayerInsight {
  return {
    figures: [{ label: 'Open events', value: fmt(rows.length) }, { label: 'Kinds', value: fmt(new Set(rows.map(row => row.category).filter(Boolean)).size) }, { label: 'With a track', value: fmt(rows.filter(row => Array.isArray(row.trackPaths) && row.trackPaths.length > 0).length) }],
    bars: { title: 'By kind', rows: countBy(rows, row => row.category) },
    itemsTitle: 'Latest reported', items: [...rows].sort((a, b) => (b.reportedAt || 0) - (a.reportedAt || 0)).slice(0, 4).map(row => ({ id: String(row.id), title: row.title, detail: row.category,
      info: naturalEventMarkerInfo(row,true) })),
    note: 'NASA EONET open-event listings (provider limit 100). Storms show reported positions only. Official weather alerts are in their own layer.' };
}


/** Active official alerts, including those whose source supplied only named
 * zones. The full set remains browsable without mounting unbounded map shapes. */
export function stormAlertInsight(rows:readonly StormAlert[],mapped:readonly StormAlert[],snapshot:StormAlertSnapshot,replay:boolean):LayerInsight{
  const drawn=new Set(mapped.map(row=>row.id)),warnings=rows.filter(row=>row.kind==='warning').length;
  return {
    figures:[{label:'Watches',value:fmt(rows.length-warnings)},{label:'Warnings',value:fmt(warnings)},{label:'Outlined',value:fmt(replay?0:mapped.length)}],
    legend:[{label:'Watch · official area',color:stormAlertColor('watch')},{label:'Warning · official area',color:stormAlertColor('warning')}],
    itemsTitle:'Official alert bulletins',itemsPageSize:20,
    items:[...rows].sort((a,b)=>Number(b.kind==='warning')-Number(a.kind==='warning')||Date.parse(b.sent)-Date.parse(a.sent)).map(row=>({
      id:row.id,title:row.title,sourceUrl:row.url,
      detail:[row.area,`Expires ${new Date(row.validUntil).toUTCString()}`,row.severity,
        replay?'Current bulletin only':!drawn.has(row.id)?row.paths.length?'Outline exceeds the map drawing budget':row.geometryNote:'Published area outline',
        !row.paths.length?row.headline:undefined].filter(Boolean).join(' · '),
      info:!replay&&drawn.has(row.id)?stormAlertMarkerInfo(row,snapshot.fetchedAt):{},
    })),
    note:[`US National Weather Service · captured ${new Date(snapshot.fetchedAt).toUTCString()}.`,
      'Selected storm-related products for the US and territories. Amber watches describe potential hazards; red warnings retain the issuing office’s warning classification.',
      'Geometry comes from NWS. Zone-only bulletins remain listed. Radar, satellite, and forecast estimates are separate sources.',
      replay?'Map replay omits this live-only feed; these are current bulletins.':'',
      snapshot.partial?'Some source rows were not accepted. Coverage is partial.':'',
      snapshot.freshness==='stale'?'The refresh failed. Showing bounded cached evidence.':'',
      Date.now()-snapshot.fetchedAt>=NWS_STORM_ALERT_MAX_AGE_MS?'The provider snapshot expired. Awaiting a new official read.':''].filter(Boolean).join(' '),
  };
}

export function fireInsight(rows: readonly any[]): LayerInsight {
  const confidence = (row: any) => fireConfidence(row.confidence);
  const frp = rows.map(row => num(row.frp)).filter(Number.isFinite);
  return {
    figures: [{ label: 'Detections', value: fmt(rows.length) }, { label: 'High confidence', value: fmt(rows.filter(row => confidence(row) === 'High').length) }, { label: 'Hottest (FRP)', value: frp.length ? `${fmt(Math.max(...frp))} MW` : '—' }],
    bars: { title: 'By confidence', rows: ['High', 'Nominal', 'Low'].map(label => ({ label, value: rows.filter(row => confidence(row) === label).length })), unit: 'detections' },
    itemsTitle: 'Most radiant', items: [...rows].sort((a, b) => Number(b.frp || 0) - Number(a.frp || 0)).slice(0, 4).map(row => ({ id: String(row.id || `${row.lat},${row.lng}`), title: row.title, detail: [row.frp !== undefined && row.frp !== '' && row.frp !== null && `${fmt(Number(row.frp))} MW`, confidence(row) ? `${confidence(row)} confidence` : 'Confidence not given'].filter(Boolean).join(' · '),
      info: { name: row.title, lat: row.lat, lng: row.lng, ...fireFacts(row), firmsFire: row } })),
    note: 'NASA FIRMS VIIRS detections as loaded (provider limit 250). FRP is fire radiative power.' };
}

export function countryGroupInsight(rows: readonly any[], kind: 'c2' | 'outage'): LayerInsight {
  const total = rows.reduce((sum, row) => sum + (Number(row.count) || 0), 0);
  const top = [...rows].sort((a, b) => (b.count || 0) - (a.count || 0));
  return kind === 'c2'
    ? { figures: [{ label: 'C2 servers listed', value: fmt(total) }, { label: 'Countries', value: fmt(rows.length) }, { label: 'Malware families', value: fmt(new Set(rows.flatMap(row => row.families || [])).size) }],
      bars: { title: 'Servers by hosting country', rows: top.slice(0, 6).map(row => ({ label: row.country, value: row.count })) },
      itemsTitle: 'Families seen', items: countBy(rows.flatMap(row => (row.families || []).map((family: string) => ({ family }))), row => row.family, 5).filter(row => row.label !== 'Other').map(row => ({ id: row.label, title: row.label, detail: `${row.value} countr${row.value === 1 ? 'y' : 'ies'}`, info: {} })),
      note: 'Feodo Tracker blocklist; a listing, not an observed attack; country-level placement.' }
    : { figures: [{ label: 'Outages, 7 days', value: fmt(total) }, { label: 'Countries', value: fmt(rows.length) }, { label: 'Ongoing', value: fmt(rows.reduce((sum, row) => sum + (row.ongoing || 0), 0)) }],
      bars: { title: 'By country', rows: top.slice(0, 6).map(row => ({ label: row.country, value: row.count })) },
      itemsTitle: 'Reported causes', items: countBy(rows.flatMap(row => row.causes || []).map((cause: string) => ({ cause })), row => String(row.cause).replace(/_/g, ' ').toLowerCase(), 5).filter(row => row.label !== 'Other').map(row => ({ id: row.label, title: row.label, detail: `${row.value} countr${row.value === 1 ? 'y' : 'ies'}`, info: {} })),
      note: 'Country-level outages; markers sit at each country\'s population centre.' };
}

export function aircraftInsight(rows: readonly any[], military: boolean): LayerInsight {
  const regional = !military && rows.some(row => row.provider === 'ADSB.lol');
  // Both adapters give altitude in metres (ADSB.lol's feet are converted on intake).
  const metres = rows.map(row => num(row.alt));
  const airborne = metres.filter(alt => Number.isFinite(alt) && alt > 50);
  return {
    figures: [{ label: 'Aircraft', value: fmt(rows.length) }, { label: 'Airborne', value: fmt(airborne.length) }, military || regional
      ? { label: 'Types', value: fmt(new Set(rows.map(row => row.type).filter(Boolean)).size) }
      : { label: 'Countries of registry', value: fmt(new Set(rows.map(row => row.country).filter(Boolean)).size) }],
    bars: { title: 'By altitude', rows: binBy(metres, [-1000, 50, 3000, 6000, 9000, 12000], ['ground', 'under 3 km', '3–6 km', '6–9 km', '9–12 km', 'over 12 km']) },
    itemsTitle: military || regional ? 'Most common types' : 'Most common registries',
    items: countBy(rows, row => military || regional ? row.desc || row.type : row.country, 4).filter(row => row.label !== 'Other').map(row => ({ id: row.label, title: row.label, detail: `${fmt(row.value)} aircraft`, info: {} })),
    note: military ? 'ADSB.lol military feed as loaded; positions only from aircraft that broadcast.' : regional ? 'ADSB.lol · regional coverage within 250 nm. Excludes aircraft flagged military.' : 'OpenSky state vectors as loaded; coverage depends on receivers.' };
}

/** Cameras: their latest stills are the media; nothing else is inferred from a camera. */
export function cameraInsight(rows: readonly { id: string; name: string; lat: number; lng: number; image?: string | null; info: Record<string, unknown> }[], provider: string): LayerInsight {
  const withImage = rows.filter(row => typeof row.image === 'string' && /^(https?:\/\/|\/api\/)/.test(row.image));
  const cameraFields = (row: typeof rows[number]) => {
    const camera = (row.info?.publicTrafficCamera || row.info?.txdotCamera) as { providerLabel?: string; status?: string; statusDescription?: string } | undefined;
    return { source: camera?.providerLabel || provider, status: camera?.status || camera?.statusDescription };
  };
  const stillIds = new Set(withImage.map(row => row.id));
  const location = (row: typeof rows[number], preview = false): InsightItem => {
    const {source, status} = cameraFields(row);
    return { id: row.id, title: row.name, detail: [source, status, !stillIds.has(row.id) && 'No still link'].filter(Boolean).join(' · '), ...(preview ? { image: row.image! } : {}), info: row.info };
  };
  const previews = withImage.filter(row => !/^(offline|inactive|disabled|out of service|unavailable|not available)$/i.test(cameraFields(row).status?.trim() || '')).slice(0, 2);
  const previewIds = new Set(previews.map(row => row.id));
  return {
    presentation: 'camera',
    figures: [{ label: 'Cameras loaded', value: fmt(rows.length) }, { label: 'Still links', value: fmt(withImage.length) }],
    media: previews.map(row => location(row, true)),
    itemsTitle: previews.length ? 'More camera locations' : 'Camera locations',
    items: rows.filter(row => !previewIds.has(row.id)).slice(0, 8).map(row => location(row)),
    note: `${provider}. Still links are advertised by the provider. Images may be unavailable or supplied as maintenance notices.` };
}

/** World datasets (airports, power plants, conflict events): the points in view with the publisher's values. */
export function datasetInsight(layer: 'airports' | 'power-plants' | 'conflict-events', points: readonly { id: string; label: string; lat: number; lng: number; kind: string; size: number | null; year: number | null; country: string | null }[], inBox: number, sizeUnit: string, publisher: string): LayerInsight {
  const sized = points.filter(point => typeof point.size === 'number' && Number.isFinite(point.size));
  const total = sized.reduce((sum, point) => sum + (point.size || 0), 0);
  const kindLabel = (kind: string) => kind.replace(/_/g, ' ').replace(/\b\w/, letter => letter.toUpperCase());
  const figures = layer === 'power-plants' ? [{ label: 'Plants in view', value: fmt(inBox) }, { label: 'Shown', value: fmt(points.length) }, { label: 'Fuels shown', value: fmt(new Set(points.map(point => point.kind)).size) }]
    : [{ label: layer === 'conflict-events' ? 'Events in view' : 'Airports in view', value: fmt(inBox) }, { label: 'Shown', value: fmt(points.length) }, { label: 'Countries shown', value: fmt(new Set(points.map(point => point.country).filter(Boolean)).size) }];
  const facts = layer === 'power-plants' ? [{ label: 'Reported capacity of shown plants', value: sized.length ? `${fmt(total)} ${sizeUnit || 'MW'}` : 'Not reported' }]
    : layer === 'conflict-events' ? [{ label: 'Deaths in shown events (best estimate)', value: sized.length ? fmt(total) : 'Not reported' }] : undefined;
  return {
    figures,
    facts,
    bars: { title: layer === 'power-plants' ? 'Shown plants by fuel' : layer === 'conflict-events' ? 'Shown events by type' : 'Shown airports by type', rows: countBy(points, point => kindLabel(point.kind)) },
    itemsTitle: layer === 'airports' ? 'Largest shown' : layer === 'power-plants' ? 'Largest shown' : 'Deadliest shown',
    items: [...sized].sort((a, b) => (b.size || 0) - (a.size || 0)).slice(0, 4).map(point => ({ id: point.id, title: point.label, detail: [layer === 'airports' ? kindLabel(point.kind) : point.size !== null ? `${fmt(point.size)} ${sizeUnit}`.trim() : '', point.year ? String(point.year) : '', point.country || ''].filter(Boolean).join(' · '),
      info: { name: point.label, lat: point.lat, lng: point.lng, summary: `${kindLabel(point.kind)}${point.size !== null ? `; ${fmt(point.size)} ${sizeUnit}`.trimEnd() : ''}${point.country ? `; ${point.country}` : ''}.`, spots: [kindLabel(point.kind)], source: publisher } })),
    note: `${publisher}; the points the map shows in this view (${fmt(points.length)} of ${fmt(inBox)}).` };
}

/** News layers: the located stories in this layer; their photos are the media. */
export function newsInsight(points: readonly { id: string; title: string; source: string; locationName: string; lat: number; lng: number; timestamp: number; priority: string; image?: string | null; recordDate?: string | null; articleTimestamp?: number; canonicalArticleId?: string }[], imageOf: (image: string | null | undefined) => string | null, now = Date.now()): LayerInsight {
  const dated = points.map(point => {
    const date = newsPointRecordedDate(point, now);
    return { point, date, at: date ? Date.parse(date) : NaN };
  });
  const recent = dated.filter(row => row.date && row.date.length > 10 && row.at <= now && now - row.at <= 86_400_000);
  const sorted = [...dated].sort((a, b) => (Number.isFinite(b.at) ? b.at : -Infinity) - (Number.isFinite(a.at) ? a.at : -Infinity));
  const seen = new Set<string>();
  const distinct = sorted.filter(({point}) => {
    const key = point.canonicalArticleId ? `article:${point.canonicalArticleId}` : `point:${point.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const latest = distinct.slice(0, 3);
  const withImage: InsightItem[] = [];
  const story = ({point,date,at}: typeof dated[number], image?: string | null): InsightItem => ({
    id: point.id, title: point.title,
    detail: [point.source, point.locationName, !date ? 'Date not recorded' : date.length > 10 && at <= now ? ago(at, now) : date].filter(Boolean).join(' · '),
    image: image || undefined, info: { newsPointId: point.id },
  });
  for (const row of distinct.slice(3)) {
    const image = imageOf(row.point.image);
    if (image) withImage.push(story(row, image));
    if (withImage.length === 3) break;
  }
  return {
    presentation: 'news',
    figures: [{ label: 'Located stories', value: fmt(points.length) }, { label: 'Last 24 h', value: fmt(recent.length) }, { label: 'Breaking', value: fmt(points.filter(point => point.priority === 'breaking').length) }],
    bars: { title: 'Place mentions', rows: countBy(points, point => point.locationName, 5) },
    media: withImage,
    itemsTitle: latest.some(row => row.date) ? 'Latest reports' : 'Reports', items: latest.map(row => story(row, imageOf(row.point.image))),
    note: 'Stories with location evidence in this layer; a place named in an article, not proof of where an event happened.' };
}

/** Population hexagons in view (Kontur, about 1,770 km² each): people in the shown hexagons and how they spread. */
export function populationInsight(rows: readonly { id: string; lat: number; lng: number; size: number | null }[], inBox: number): LayerInsight {
  const people = rows.map(row => num(row.size)).filter(value => Number.isFinite(value) && value > 0);
  const total = people.reduce((sum, value) => sum + value, 0);
  const densest = [...rows].filter(row => Number.isFinite(num(row.size))).sort((a, b) => num(b.size) - num(a.size)).slice(0, 3);
  return {
    figures: [{ label: 'Hexagons shown', value: fmt(rows.length) }, { label: 'In view', value: fmt(inBox) }],
    facts: [{ label: 'People in shown hexagons', value: people.length ? fmt(total) : 'Not reported' }],
    bars: { title: 'Hexagons by people', rows: binBy(people, [1, 1_000, 10_000, 100_000, 1_000_000], ['under 1k', '1k–10k', '10k–100k', '100k–1M', '1M+']) },
    itemsTitle: 'Most populated hexagons', items: densest.map(row => ({ id: row.id, title: `${fmt(num(row.size))} people`, detail: `${row.lat.toFixed(2)}, ${row.lng.toFixed(2)}`,
      info: { name: `${fmt(num(row.size))} people in this hexagon`, lat: row.lat, lng: row.lng, summary: 'Kontur Population 2023 hexagon (about 1,770 km²).', spots: ['Population'] } })),
    note: `Kontur Population 2023 (CC BY 4.0); the hexagons the map shows (${fmt(rows.length)} of ${fmt(inBox)} in view).` };
}

/** Submarine cables: the kept revision's listing; the legend is the map's own line colours. */
export function cableInsight(cables: readonly { id: string; name: string; lengthKm: number | null; rfsYear: number | null; planned: boolean | null; landingIds: string[]; objectId: string }[],
  landings: readonly { id: string; lat: number; lng: number; cableIds: string[] }[], colours: { live: string; cut: string }): LayerInsight {
  const byId = new Map(landings.map(landing => [landing.id, landing]));
  const decade = (year: number | null) => year ? `${Math.floor(year / 10) * 10}s` : null;
  const decades = countBy(cables, cable => decade(cable.rfsYear), 12).filter(row => row.label !== 'Other').sort((a, b) => a.label.localeCompare(b.label));
  const longest = [...cables].filter(cable => cable.lengthKm).sort((a, b) => (b.lengthKm || 0) - (a.lengthKm || 0)).slice(0, 4);
  return {
    figures: [{ label: 'Cables', value: fmt(cables.length) }, { label: 'Planned', value: fmt(cables.filter(cable => cable.planned).length) }, { label: 'Stations', value: fmt(landings.filter(landing => landing.cableIds.length).length) }],
    bars: { title: 'Ready for service, by decade', rows: decades },
    legend: [{ color: colours.live, label: 'In service (pulse is a visual, not traffic)' }, { color: `${colours.live}55`, label: 'Planned' }, { color: colours.cut, label: 'Cut in a scenario' }],
    itemsTitle: 'Longest listed', items: longest.map(cable => { const at = cable.landingIds.map(id => byId.get(id)).find(Boolean);
      return { id: cable.id, title: cable.name, detail: `${fmt(cable.lengthKm || 0)} km${cable.rfsYear ? ` · ${cable.rfsYear}` : ''}`,
        info: at ? { name: cable.name, lat: at.lat, lng: at.lng, summary: `Submarine cable, ${fmt(cable.lengthKm || 0)} km.`, spots: ['Submarine cable'], infrastructure: { kind: 'cable', id: cable.id }, objectId: cable.objectId } : {} }; }),
    note: 'TeleGeography Submarine Cable Map, kept in Unified Memory. Click a cable or station for its card and chokepoint scenarios.' };
}

/** Tectonic plates (PB2002): plates and boundary kinds, in the map's colours. */
export function plateInsight(plates: readonly { code: string }[], boundaries: readonly { subduction: boolean }[], colours: { ridge: string; subduction: string }): LayerInsight {
  const subduction = boundaries.filter(boundary => boundary.subduction).length;
  return {
    figures: [{ label: 'Plates', value: fmt(plates.length) }, { label: 'Boundary segments', value: fmt(boundaries.length) }, { label: 'Subduction', value: fmt(subduction) }],
    legend: [{ color: colours.ridge, label: 'Other boundaries' }, { color: colours.subduction, label: 'Subduction zones' }],
    note: 'PB2002 (Bird 2003, ODC-By); plates kept in Unified Memory with the plates they border.' };
}

/** Elevation and depth contours in view: the levels drawn, in the look's colours. */
export function contourInsight(levels: readonly { metres: number; major: boolean; segments: unknown[] }[], colour: string, depthColour = colour): LayerInsight {
  const land = levels.filter(level => level.metres >= 0).map(level => level.metres), sea = levels.filter(level => level.metres < 0).map(level => level.metres);
  const step = (list: number[]) => list.length > 1 ? Math.abs(list[1] - list[0]) : null, landStep = step(land), seaStep = step(sea);
  return {
    figures: [{ label: 'Height interval', value: landStep ? `${fmt(landStep)} m` : '—' }, { label: 'Highest line', value: land.length ? `${fmt(Math.max(...land))} m` : '—' }, { label: 'Deepest line', value: sea.length ? `${fmt(-Math.min(...sea))} m` : '—' }],
    legend: [{ color: colour, label: 'Height (every fifth brighter)' }, ...(sea.length ? [{ color: depthColour, shape: 'dashed' as const, label: `Depth${seaStep ? `, every ${fmt(seaStep)} m` : ''}` }] : [])],
    note: 'From the terrain tiles under this view (AWS Open Data; ocean depth from the same tiles); each land line at its own height, depth lines on the sea surface. Nothing is kept.' };
}

/** What the map hands Data layers for a layer: references to the rows it already holds, never copies. The insight is
 * built only when the layer's view is open, in Data layers' own code (World Map route closure budget). */
export type LayerInsightInput =
  | { kind: 'quakes' | 'events' | 'fires' | 'c2' | 'outages'; rows: readonly any[] }
  | {kind:'storm-alerts';rows:readonly StormAlert[];mapped:readonly StormAlert[];snapshot:StormAlertSnapshot;replay:boolean}
  | { kind: 'aircraft'; rows: readonly any[]; military: boolean }
  | { kind: 'cameras'; rows: Parameters<typeof cameraInsight>[0]; provider: string }
  | { kind: 'news'; points: Parameters<typeof newsInsight>[0]; imageOf: Parameters<typeof newsInsight>[1] }
  | { kind: 'dataset'; layer: Parameters<typeof datasetInsight>[0]; rows: Parameters<typeof datasetInsight>[1]; inBox: number; sizeUnit: string; publisher: string }
  | { kind: 'population'; rows: Parameters<typeof populationInsight>[0]; inBox: number }
  | { kind: 'built'; insight: LayerInsight };
export function buildLayerInsight(input: LayerInsightInput): LayerInsight {
  switch (input.kind) {
    case 'quakes': return quakeInsight(input.rows);
    case 'events': return naturalEventInsight(input.rows);
    case 'storm-alerts':return stormAlertInsight(input.rows,input.mapped,input.snapshot,input.replay);
    case 'fires': return fireInsight(input.rows);
    case 'c2': return countryGroupInsight(input.rows, 'c2');
    case 'outages': return countryGroupInsight(input.rows, 'outage');
    case 'aircraft': return aircraftInsight(input.rows, input.military);
    case 'cameras': return cameraInsight(input.rows, input.provider);
    case 'news': return newsInsight(input.points, input.imageOf);
    case 'dataset': return datasetInsight(input.layer, input.rows, input.inBox, input.sizeUnit, input.publisher);
    case 'population': return populationInsight(input.rows, input.inBox);
    case 'built': return input.insight;
  }
}
