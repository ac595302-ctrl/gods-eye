import { z } from 'zod';
import type { MapResearchPoint, MapResearchSnapshot } from '../../../../shared/mapResearch';

/** What one map_context call gives the model (F-431, 21 Dec 2026). A page used to be the next 20 records in the order
 * the map held them: cameras came first, so the first page an answer started from was always cameras, and a page of news
 * (long summaries, addresses and picture addresses) went over the engine's 64 KB limit for one tool result, which the
 * model saw only as an error. A page now starts with what is dated, says where the reports are, and is bounded. */
export const MAP_CONTEXT_PAGE = 20;
/** Bytes of one page, well under the engine's limit for one tool result. */
export const MAP_CONTEXT_BYTES = 36_000;
/** Reads of the captured map in one answer. They cost no request and no money; the bound stops a loop. */
export const MAP_CONTEXT_READS = 40;

export const mapContextInput = z.object({
  query: z.string().max(200).optional(), offset: z.number().int().min(0).max(12_000).optional(),
  kind: z.enum(['reports', 'events', 'places']).optional(), layerId: z.string().max(120).optional(),
}).strict();
export type MapContextInput = z.infer<typeof mapContextInput>;
type Kind = NonNullable<MapContextInput['kind']>;

const time = (point: MapResearchPoint) => { const at = point.date ? Date.parse(point.date) : NaN; return Number.isFinite(at) ? at : null; };
/** A report stands on a news layer (the app's or the person's own); an event is another dated record; the rest are
 * standing places such as cameras. */
const kindOf = (point: MapResearchPoint): Kind => point.layerId.startsWith('news') || (point.place && point.url) ? 'reports' : time(point) === null ? 'places' : 'events';
const RANK: Record<Kind, number> = { reports: 0, events: 1, places: 2 };
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
/** Whole sentences up to the limit, or whole words when the first sentence is longer. */
function shortText(text: string, limit: number) {
  if (text.length <= limit) return text;
  const head = text.slice(0, limit), sentence = head.search(/[.!?][^.!?]*$/);
  return sentence > limit * 0.4 ? head.slice(0, sentence + 1) : head.slice(0, Math.max(1, head.lastIndexOf(' ')));
}

/** One order per snapshot: reports newest first, then dated events newest first, then places in the map's own order. */
const ordered = new WeakMap<MapResearchSnapshot, MapResearchPoint[]>();
function inOrder(snapshot: MapResearchSnapshot) {
  const known = ordered.get(snapshot); if (known) return known;
  const rows = snapshot.points.map((point, index) => ({ point, index, rank: RANK[kindOf(point)], at: time(point) ?? 0 }))
    .sort((a, b) => a.rank - b.rank || b.at - a.at || a.index - b.index).map(row => row.point);
  ordered.set(snapshot, rows); return rows;
}

/** Where the reports are, most first: the question "which places have the most reporting" needs no paging. */
export function reportsByPlace(points: readonly MapResearchPoint[], limit = 15) {
  const places = new Map<string, { place: string; reports: number; publishers: Set<string>; newest: number; lat: number; lng: number }>();
  for (const point of points) {
    if (kindOf(point) !== 'reports' || !point.place) continue;
    const row = places.get(point.place) || { place: point.place, reports: 0, publishers: new Set<string>(), newest: 0, lat: point.lat, lng: point.lng };
    row.reports++; if (point.source) row.publishers.add(point.source); row.newest = Math.max(row.newest, time(point) ?? 0);
    places.set(point.place, row);
  }
  const rows = [...places.values()].sort((a, b) => b.reports - a.reports || b.newest - a.newest);
  return { places: rows.length, rows: rows.slice(0, limit).map(row => ({ place: row.place, reports: row.reports, publishers: row.publishers.size, ...(row.newest ? { newest: new Date(row.newest).toISOString() } : {}), lat: row.lat, lng: row.lng })) };
}

export function readMapContext(snapshot: MapResearchSnapshot, args: MapContextInput) {
  const terms = (args.query || '').toLowerCase().split(/\s+/).filter(Boolean), offset = args.offset || 0;
  const matches = inOrder(snapshot).filter(point => (!args.kind || kindOf(point) === args.kind) && (!args.layerId || point.layerId === args.layerId || point.layerIds?.includes(args.layerId))
    && (!terms.length || (text => terms.every(term => text.includes(term)))(`${point.title} ${point.place || ''} ${point.summary || ''} ${point.source || ''} ${point.layerId}`.toLowerCase())));
  const first = offset === 0, used = snapshot.layers.filter(layer => layer.enabled || layer.loaded > 0), off = snapshot.layers.filter(layer => !layer.enabled && !layer.loaded);
  const counts: Record<Kind, number> = { reports: 0, events: 0, places: 0 };
  for (const point of matches) counts[kindOf(point)]++;
  const head = {
    camera: snapshot.camera, mapTime: snapshot.mapTime, layers: used,
    ...(first ? { layersOff: off.map(layer => layer.id) } : { layersOff: off.length }),
    notices: first ? snapshot.notices : snapshot.notices.slice(0, 1),
    totalPoints: snapshot.points.length, matched: matches.length, matchedByKind: counts,
    ...(first ? { reportsByPlace: reportsByPlace(matches) } : {}),
    note: 'Operator map snapshot, not a live provider fetch. Rows: reports newest first, then dated events, then standing places such as cameras; use kind, layerId or query to go straight to one of them. reportsByPlace counts all matching reports, not only this page. Layers that are off or not loaded are listed and have no rows. News outside the snapshot is searchable with feed_search.',
  };
  let room = MAP_CONTEXT_BYTES - bytes(head);
  const points: MapResearchPoint[] = [];
  for (const point of matches.slice(offset, offset + MAP_CONTEXT_PAGE)) {
    // The picture stays with the citation; the model reads words. The address stays when it is short enough to read.
    const { image: _image, summary, url, ...rest } = point;
    const row = { ...rest, ...(summary ? { summary: shortText(summary, 420) } : {}), ...(url && url.length <= 400 ? { url } : {}) };
    const size = bytes(row) + 60;
    if (points.length && size > room) break;
    room -= size; points.push(row);
  }
  return { head, points, nextOffset: offset + points.length < matches.length ? offset + points.length : null,
    originals: new Map(points.map(point => [point.id, matches[offset + points.indexOf(point)]])) };
}

/** The step line for the run details, so two different reads never read the same. */
export function mapContextSummary(args: MapContextInput, layerName: (id: string) => string) {
  const from = args.offset ? `, from record ${args.offset + 1}` : '';
  const what = args.kind === 'reports' ? 'reports' : args.kind === 'events' ? 'events' : args.kind === 'places' ? 'places' : 'records';
  if (args.query?.trim()) return `Search the map: ${args.query.trim()}${from}`;
  if (args.layerId) return `Read the map's ${what} on ${layerName(args.layerId)}${from}`;
  return args.kind || args.offset ? `Read the map's ${what}${from}` : 'Read the map: layers and newest reports';
}
