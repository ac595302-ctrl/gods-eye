import type { NewsGeoPoint, NewsRegion } from './geographic-data/newsGeoExtraction';

/** Live Geo Feed activity (owner, 28 Nov 2026: panels need "lots of visuals and graphs"). Located stories per UTC hour
 * for the last 24 hours, with the breaking share, and the regions with the most located stories in that window. Only
 * the stories the feed already holds are counted; an hour with none stays zero, and older stories are counted apart
 * rather than folded into the first hour. */

export type GeoFeedHour = { start: number; total: number; breaking: number };
export type GeoFeedActivity = { hours: GeoFeedHour[]; inWindow: number; breaking: number; older: number; peak: GeoFeedHour | null;
  regions: Array<{ region: Exclude<NewsRegion, 'global'>; count: number }> };

const HOUR = 3_600_000;
export const REGION_LABELS: Record<Exclude<NewsRegion, 'global'>, string> = { 'north-america': 'North America', 'latin-america': 'Latin America', europe: 'Europe',
  'middle-east': 'Middle East', africa: 'Africa', 'asia-pacific': 'Asia-Pacific' };

export function geoFeedActivity(points: readonly Pick<NewsGeoPoint, 'timestamp' | 'priority' | 'region' | 'recordDate'>[], now = Date.now(), hourCount = 24): GeoFeedActivity {
  const current = Math.floor(now / HOUR) * HOUR, first = current - (hourCount - 1) * HOUR;
  const hours: GeoFeedHour[] = Array.from({ length: hourCount }, (_, index) => ({ start: first + index * HOUR, total: 0, breaking: 0 }));
  const regions = new Map<Exclude<NewsRegion, 'global'>, number>();
  let inWindow = 0, breaking = 0, older = 0;
  for (const point of points) {
    if (point.recordDate === null) continue; // the publisher gave no date: its receipt time is not its hour
    const at = Number(point.timestamp);
    if (!Number.isFinite(at) || at >= current + HOUR) continue; // no time, or later than this hour: not placed on the chart
    if (at < first) { older++; continue; }
    const hour = hours[Math.floor((at - first) / HOUR)];
    hour.total++; inWindow++;
    if (point.priority === 'breaking') { hour.breaking++; breaking++; }
    if (point.region && point.region !== 'global') regions.set(point.region, (regions.get(point.region) || 0) + 1);
  }
  const peak = hours.reduce<GeoFeedHour | null>((best, hour) => hour.total > (best?.total ?? 0) ? hour : best, null);
  return { hours, inWindow, breaking, older, peak, regions: [...regions].map(([region, count]) => ({ region, count })).sort((a, b) => b.count - a.count || a.region.localeCompare(b.region)).slice(0, 3) };
}
