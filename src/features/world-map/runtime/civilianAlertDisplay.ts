import { CIVILIAN_ALERT_MAX_AGE_MS, type CivilianAlertFeature, type CivilianAlertPosition, type CivilianAlertSnapshot, type CivilianAlertSource } from '../contracts/civilianAlerts';
import type { LayerInsight } from './layerInsights';

export const ALERT_OUTLINE = '#ff9865', ALERT_POINT = '#ffcf75', HAZARD_MODEL = '#bda5ff';
type Location = { lng: number; lat: number; altitude: number };
type Drawing = { model: boolean; id: string; paths: Location[][]; anchor: Location; label: string; info: Record<string, unknown> };
const valid = (pair: CivilianAlertPosition) => Array.isArray(pair) && Number.isFinite(pair[0]) && Number.isFinite(pair[1]) &&
  Math.abs(pair[0]) <= 180 && Math.abs(pair[1]) <= 90;
const location = ([lng, lat]: CivilianAlertPosition) => ({ lng, lat, altitude: 12 });
const webLink = (url: string) => /^https:\/\//i.test(url) ? url : undefined;
const stamp = (date: string | null) => date && Number.isFinite(Date.parse(date)) ? new Date(date).toUTCString() : 'unknown';

export function sourceFresh(source: CivilianAlertSource, now: number) {
  const elapsed = now - Date.parse(source.retrievedAt || '');
  return source.state === 'ready' && elapsed >= -60_000 && elapsed < CIVILIAN_ALERT_MAX_AGE_MS;
}

/** No centroids or approximated rings. An area label attaches to a published boundary vertex.
 * Keep every part, including interior rings, or list the bulletin without a map drawing. */
function shape({ geometry }: CivilianAlertFeature, pathsLeft: number, verticesLeft: number) {
  if (!geometry) return null;
  if (geometry.type === 'Point') return valid(geometry.coordinates) ? { anchor: location(geometry.coordinates), paths: [], vertices: 0 } : null;
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  const paths: Location[][] = [];
  let vertices = 0;
  for (const polygon of polygons) {
    if (!polygon.length) return null;
    for (const ring of polygon) {
      vertices += ring.length;
      if (vertices > verticesLeft || paths.length >= pathsLeft || ring.length < 4 || !ring.every(valid)) return null;
      const [lng, lat] = ring[0], last = ring[ring.length - 1];
      if (last[0] !== lng || last[1] !== lat) return null;
      paths.push(ring.map(location));
    }
  }
  return paths.length ? { anchor: paths[0][0], paths, vertices } : null;
}

export function civilianAlertDisplay(snapshot: CivilianAlertSnapshot, now: number, refreshFailed = false) {
  const sources = new Map(snapshot.sources.map(source => [source.id, source]));
  const drawings: Drawing[] = [];
  const items: NonNullable<LayerInsight['items']> = [];
  let next = Infinity, paths = 0, vertices = 0, areas = 0, points = 0, ready = 0;
  const coverage = snapshot.sources.map(source => {
    const usable = !refreshFailed && sourceFresh(source, now);
    if (usable) {
      ready++;
      next = Math.min(next, Date.parse(source.retrievedAt!) + CIVILIAN_ALERT_MAX_AGE_MS);
    }
    const state = usable ? source.partial ? 'partial' : 'checked' : source.state === 'unavailable' ? 'unavailable' : 'outdated';
    return { name: source.name, url: webLink(source.url),
      detail: [source.coverage, state, source.retrievedAt && stamp(source.retrievedAt), source.error].filter(Boolean).join(' · ') };
  });
  // Take one bulletin per agency per round so one large national feed cannot take every marker.
  const groups = new Map<string, CivilianAlertFeature[]>();
  for (const feature of snapshot.alerts.features) {
    const key = feature.properties.sourceId;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(feature);
  }
  const ordered: CivilianAlertFeature[] = [];
  const lists = [...groups.values()];
  const longest = Math.max(0, ...lists.map(list => list.length));
  for (let i = 0; i < longest; i++) {
    for (const list of lists) if (list[i]) ordered.push(list[i]);
  }
  for (const feature of ordered) {
    const p = feature.properties, source = sources.get(p.sourceId);
    if (refreshFailed || !source || !sourceFresh(source, now)) continue;
    const start = Date.parse(p.effectiveAt || p.sentAt || ''), end = Date.parse(p.expiresAt || '');
    if (p.expiresAt && (!Number.isFinite(end) || end <= now)) continue;
    if (start > now) { next = Math.min(next, start); continue; }
    if (Number.isFinite(end)) next = Math.min(next, end);
    const id = feature.id;
    const model = source.kind === 'hazard-assessment' || p.kind === 'hazard-assessment';
    const draw = drawings.length < 64 ? shape(feature, 120 - paths, 12_000 - vertices) : null;
    const placement = !feature.geometry ? p.area ? 'Area name only' : 'Location unavailable' : !draw ? 'Listed only' : draw.paths.length ? 'Published outline · label on edge' : 'Published point';
    const detail = [source.name, model && (p.locationBasis || 'Estimated hazard impact'), placement, p.severity, (model ? 'Updated ' : 'Issued ') + stamp(p.sentAt), (model ? 'Assessment ends ' : 'Expires ') + stamp(p.expiresAt)].filter(Boolean).join(' · ');
    const name = [model && 'Hazard assessment', p.title, p.area].filter(Boolean).join(' · ');
    const url = webLink(p.url);
    const info = draw ? { name, lat: draw.anchor.lat, lng: draw.anchor.lng, url,
      summary: [detail, 'Snapshot ' + stamp(source.retrievedAt), p.description].filter(Boolean).join(' · '), spots: [model ? 'Hazard assessment' : 'Civilian bulletin', placement] } : {};
    items.push({ id, title: name, detail, sourceUrl: url, info });
    if (!draw) continue;
    paths += draw.paths.length;
    vertices += draw.vertices;
    if (draw.paths.length) areas++; else points++;
    drawings.push({ id, model, label: model ? 'Modelled impact' : p.area && p.area.length <= 56 ? p.area : p.title.length <= 56 ? p.title : source.name, anchor: draw.anchor, paths: draw.paths, info });
  }
  const insight: LayerInsight = {
    figures: [{ label: 'Areas', value: String(areas) }, { label: 'Points', value: String(points) }, { label: 'List only', value: String(items.length - drawings.length) }],
    agencies: coverage, items, itemsPageSize: 6, itemsTitle: 'Reported areas',
    legend: [{ color: ALERT_OUTLINE, label: 'Warning outline' }, { color: ALERT_POINT, label: 'Reported point' }, { color: HAZARD_MODEL, label: 'Modelled impact' }],
    note: [refreshFailed && 'Refresh failed. Map alerts are hidden until a successful read.', 'Coverage is incomplete. Check local authorities for current warnings. Country lines show geography only.'].filter(Boolean).join(' '),
  };
  return { drawings, insight, next, ready, count: items.length };
}
