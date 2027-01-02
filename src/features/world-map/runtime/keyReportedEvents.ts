import type { NewsGeoPoint } from './geographic-data/newsGeoExtraction';
import { newsPointRecordedDate } from './recordedNewsDate';

/** A read-only view of existing priority reporting. Each row remains its original
 * source record; shared words, locations or dates do not establish event identity. */
export function keyReportedEvents(points: readonly NewsGeoPoint[], search = '', now = Date.now()): NewsGeoPoint[] {
  const query = search.trim().toLowerCase();
  const rows = points.filter(point =>
    (point.sourceType === 'flash-wire' || point.sourceType === 'unified-news') &&
    point.priority !== 'normal' && !point.synthetic && !point.modelGenerated &&
    !point.privateSourceType && Boolean(point.source.trim()) &&
    (!query || [point.title, point.source, point.locationName].some(value => value.toLowerCase().includes(query))));
  return rows.map(point => ({ point, date: Date.parse(newsPointRecordedDate(point, now) || '') || 0 }))
    .sort((a, b) => b.date - a.date || a.point.id.localeCompare(b.point.id))
    .map(({ point }) => point);
}
