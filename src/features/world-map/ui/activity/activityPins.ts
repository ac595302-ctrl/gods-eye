import type { ActivityObservation } from '../../contracts/worldActivity';
import type { GlyphView } from '../../runtime/layerGlyphs';

export type ActivityPin = ActivityObservation & { count: number };
export type ActivityLayer = {
  kind: 'air' | 'baltic';
  label: string;
  selected?: string;
  pins(view: GlyphView, lite: boolean): ActivityPin[];
  select(point: ActivityPin, range: number): void;
};

/** Bound the number of calls into the existing glyph atlas. Never average a location onto land.
 * A group sits at one observed position and opens that area. At street scale it splits into the
 * individual observed positions. Horizontal distances wrap at the antimeridian. */
export function activityPins(rows: readonly ActivityObservation[], view: GlyphView, lite: boolean, selected?: string) {
  const km = Math.max(1, view.range / 1000);
  const max = lite ? 40 : 96;
  const cos = Math.max(.05, Math.cos(view.center.lat * Math.PI / 180));
  const step = Math.max(.02, km / (lite ? 8 : 13));
  const bins = new Map<string, { row: ActivityObservation; count: number; distance: number }>();
  for (const row of rows) {
    const y = (row.lat - view.center.lat) * 111;
    const x = (((row.lng - view.center.lng + 540) % 360) - 180) * 111 * cos;
    if (km < 11_000 && Math.max(Math.abs(y), Math.abs(x)) > km * 1.8) continue;
    const key = Math.round(row.lat * 111 / step) + '/' + Math.round(row.lng * 111 * cos / step);
    const d = row.id === selected ? -1 : x * x + y * y, current = bins.get(key);
    if (!current) bins.set(key, { row, count: 1, distance: d });
    else {
      current.count++;
      if (d < current.distance) { current.row = row; current.distance = d; }
    }
  }
  return Array.from(bins.values()).sort((a, b) => a.distance - b.distance)
    .slice(0, max).map(({row, count}) => ({...row, count}));
}
