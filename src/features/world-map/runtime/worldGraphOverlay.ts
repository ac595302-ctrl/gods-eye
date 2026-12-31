import { graphHandoffVerification, graphSelectionLimits, type ResolvedGraphHandoff, type GraphRecord, type GraphRelation } from '../../../shared/graphHandoff';

type Place = { lat: number; lng: number; altitude: number };
type Site = { index: number; point: Place; count: number };
type RecordRow = { record: GraphRecord; site?: Site; number: number };
type Stroke = { index: number; coordinates: Place[]; count: number };
export type WorldGraphScene = { sites: Site[]; strokes: Stroke[]; pick(index: number): void };

// A temporary display is never fed to Memory layers, Ask Map, snapshots or
// marker detail readers. Only coordinates and local ordinals reach the globe.
function siteKey(lat: number, lng: number) {
  // +180 and -180 denote one meridian. Longitude is immaterial at a pole.
  return lat + ',' + (Math.abs(lat) === 90 ? 0 : lng === 180 ? -180 : lng);
}

/** Called only for a response freshly checked by useDisplayGraph under the
 * receiving owner. The proof binds the ordered records and assertions.
 * Distinct assertions may share one geographic stroke, never one list row. */
export function worldGraphOverlay(graph: ResolvedGraphHandoff, now = Date.now()) {
  if (graph?.stage !== 'verify' || graph.origin !== 'neural-map' || graph.destination !== 'world-map'
    || !Array.isArray(graph.items) || graph.items.length > graphSelectionLimits.records
    || !Array.isArray(graph.relations) || graph.relations.length > graphSelectionLimits.relations
    || !Number.isSafeInteger(graph.graphRevision) || graph.graphRevision < 0 || typeof graph.policyFingerprint !== 'string' || !graph.policyFingerprint
    || !Number.isFinite(Date.parse(graph.resolvedAt))
    || (graph.expiresAt !== null && !(Date.parse(graph.expiresAt) > now))) return null;
  try { graphHandoffVerification(graph); } catch { return null; }
  const sites = new Map<string, Site>(), records = new Map<string, RecordRow>();
  let placed = 0;
  for (const record of graph.items) {
    // The ordinary cross-app channel never carries private operator assertions.
    if (!record.sourceIds.length || ![record.title, record.kind, record.reviewStatus, record.epistemicClass]
      .every(v => typeof v === 'string' && !!v) || (record.subtype !== null && typeof record.subtype !== 'string')) return null;
    const row: RecordRow = { record, number: records.size + 1 };
    if (record.location !== null) {
      const point = record.location;
      if (point?.basis !== 'recorded' || !Number.isFinite(point.lat) || Math.abs(point.lat) > 90
        || !Number.isFinite(point.lng) || Math.abs(point.lng) > 180) return null;
      const { lat, lng } = point, key = siteKey(lat, lng);
      const site = sites.get(key) ?? { index: sites.size, point: { lat, lng, altitude: 14 }, count: 0 };
      sites.set(key, site);
      site.count++;
      row.site = site;
      placed++;
    }
    records.set(record.objectId, row);
  }
  if (!placed) return null;
  const strokes = new Map<string, Stroke>();
  let missing = 0, coincident = 0;
  const links: { edge: GraphRelation; from: RecordRow; to: RecordRow; stroke?: Stroke }[] = [];
  for (const edge of graph.relations) {
    const from = records.get(edge.sourceObjectId), to = records.get(edge.targetObjectId);
    if (!from || !to || edge.basis !== 'source' || ![edge.label, edge.validationStatus, edge.epistemicStatus]
      .every(v => typeof v === 'string' && !!v) || (edge.scheme !== null && typeof edge.scheme !== 'string')
      || (edge.validFrom !== null && !(Date.parse(edge.validFrom) <= now))
      || (edge.validTo !== null && !(Date.parse(edge.validTo) > now))) return null;
    let stroke: Stroke | undefined;
    if (!from.site || !to.site) missing++;
    else if (from.site === to.site) coincident++;
    else {
      const a = from.site.index, b = to.site.index;
      const key = a < b ? a + '/' + b : b + '/' + a;
      stroke = strokes.get(key) ?? { index: strokes.size, coordinates: [from.site.point, to.site.point], count: 0 };
      strokes.set(key, stroke);
      stroke.count++;
    }
    links.push({ edge, from, to, stroke });
  }
  return { graph, records: [...records.values()], links, sites: [...sites.values()],
    strokes: [...strokes.values()], placed, missing, coincident };
}
export type WorldGraphOverlay = NonNullable<ReturnType<typeof worldGraphOverlay>>;

/** Respect GlobeView's performance ceiling. Both pages remain explicitly
 * selectable, and all relations stay in the evidence list on either page. */
export function strokePage(view: WorldGraphOverlay, performanceMode: boolean, requested: number) {
  const size = performanceMode ? 150 : graphSelectionLimits.relations;
  const pages = Math.max(1, Math.ceil(view.strokes.length / size));
  const page = requested >= 0 && requested < pages ? requested : 0;
  return { page, pages, size, strokes: view.strokes.slice(page * size, (page + 1) * size) };
}
