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

export type AlertScope = { query: string; country: string; feed: string; page: number };
export const allAlerts: AlertScope = { query: '', country: '', feed: '', page: 0 };
type Option = { key: string; name: string };
export type AlertControls = {
  scope: AlertScope; countries: Option[]; feeds: Option[]; total: number; matches: number; pages: number;
  change(scope: AlertScope): void;
};
const PAGE = 6;

export function civilianAlertDisplay(snapshot: CivilianAlertSnapshot, now: number, refreshFailed = false, scope = allAlerts) {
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
  const countries = new Map<string, string>();
  const terms = scope.query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const groups = new Map<string, CivilianAlertFeature[]>();
  let total = 0;
  for (const feature of snapshot.alerts.features) {
    const p = feature.properties, source = sources.get(p.sourceId);
    if (refreshFailed || !source || !sourceFresh(source, now)) continue;
    const start = Date.parse(p.effectiveAt || p.sentAt || ''), end = Date.parse(p.expiresAt || '');
    if (!Number.isFinite(end) || end <= now || !Number.isFinite(start) || end <= start) continue;
    if (start > now) { next = Math.min(next, start); continue; }
    next = Math.min(next, end);
    total++;
    const country = p.countryCode || p.country || '';
    if (country) countries.set(country, p.country || country);
    if (scope.country && country !== scope.country || scope.feed && source.id !== scope.feed) continue;
    if (terms.length) {
      const text = [p.title, p.area, p.country, p.countryCode, p.source, p.authority, source.name, p.severity].join(' ').toLocaleLowerCase();
      if (!terms.every(term => text.includes(term))) continue;
    }
    const group = country || p.sourceId;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(feature);
  }
  // Interleave countries before budgeting. Give the current page first use of the
  // map so a bulletin far down a large feed can still be located without reloading.
  const ordered: CivilianAlertFeature[] = [];
  let lists = [...groups.values()];
  for (let i = 0; lists.length; i++) {
    for (const list of lists) ordered.push(list[i]);
    lists = lists.filter(list => list.length > i + 1);
  }
  const count = ordered.length, pages = Math.max(1, Math.ceil(count / PAGE));
  const page = Math.min(scope.page, pages - 1), from = page * PAGE;
  const visible = ordered.slice(from, from + PAGE);
  const prioritized = [...visible, ...ordered.slice(0, from), ...ordered.slice(from + PAGE)];
  for (const [index, feature] of prioritized.entries()) {
    if (index >= visible.length && drawings.length >= 64) break;
    const p = feature.properties, source = sources.get(p.sourceId)!;
    const id = feature.id;
    const model = source.kind === 'hazard-assessment' || p.kind === 'hazard-assessment';
    const draw = drawings.length < 64 ? shape(feature, 120 - paths, 12_000 - vertices) : null;
    if (!draw && index >= visible.length) continue;
    const placement = !feature.geometry ? p.area ? 'Area name only' : 'Location unavailable' : !draw ? 'List only · drawing limit or unusable shape' : draw.paths.length ? 'Published outline · label on edge' : 'Published point';
    const detail = [p.authority && p.authority !== source.name && p.authority, source.name, model && (p.locationBasis || 'Estimated hazard impact'), placement, p.severity, (model ? 'Updated ' : 'Issued ') + stamp(p.sentAt), (model ? 'Assessment ends ' : 'Expires ') + stamp(p.expiresAt)].filter(Boolean).join(' · ');
    const name = [model && 'Hazard assessment', p.title, p.area, p.country && p.area !== p.country && p.country].filter(Boolean).join(' · ');
    const url = webLink(p.url);
    const info = draw ? { name, lat: draw.anchor.lat, lng: draw.anchor.lng, url,
      summary: [detail, 'Snapshot ' + stamp(source.retrievedAt), p.description].filter(Boolean).join(' · '), spots: [model ? 'Hazard assessment' : 'Civilian bulletin', placement] } : {};
    if (index < visible.length) items.push({ id, title: name, detail, sourceUrl: url, info });
    if (!draw) continue;
    paths += draw.paths.length;
    vertices += draw.vertices;
    if (draw.paths.length) areas++; else points++;
    drawings.push({ id, model, label: model ? 'Modelled impact' : p.area && p.area.length <= 56 ? p.area : p.title.length <= 56 ? p.title : source.name, anchor: draw.anchor, paths: draw.paths, info });
  }
  const insight: LayerInsight = {
    figures: [{ label: 'Areas', value: String(areas) }, { label: 'Points', value: String(points) }, { label: 'List only', value: String(count - drawings.length) }],
    agencies: coverage, items, itemsPageSize: PAGE, itemsTitle: 'Reported areas',
    legend: [{ color: ALERT_OUTLINE, label: 'Warning outline' }, { color: ALERT_POINT, label: 'Reported point' }, { color: HAZARD_MODEL, label: 'Modelled impact' }],
    note: [refreshFailed && 'Refresh failed. Map alerts are hidden until a successful read.', 'Check local authorities for current warnings. Opening links or filtering results does not change agency coverage.'].filter(Boolean).join(' '),
  };
  const filters = {
    scope: { ...scope, page }, total, matches: count, pages,
    countries: [...countries].map(([key, name]) => ({key, name})).sort((a,b) => a.name.localeCompare(b.name)),
    feeds: snapshot.sources.map(source => ({key: source.id, name: source.name})),
  };
  return { drawings, insight, next, ready, count, filters };
}
