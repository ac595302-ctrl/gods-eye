import type { SituationArea } from '../contracts/situationFilter';
import { longitudeSpan } from './situationAreaDraft';

/** The packaged Natural Earth land uses an equirectangular 720 × 360 plane.
 * A view can continue past its right edge into the next copy of the world. */
export type AreaFrame = { west: number; north: number; width: number };
export const WORLD_FRAME: AreaFrame = { west: -180, north: 90, width: 360 };
export const DATE_LINE_FRAME: AreaFrame = { ...WORLD_FRAME, west: 0 };
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(n, hi));

export function frameAround(area: SituationArea): AreaFrame {
  const span = longitudeSpan(area);
  const width = clamp(Math.max(span, 2 * (area.north - area.south)) * 1.55, 3, 360);
  if (width === 360) return area.west > area.east ? DATE_LINE_FRAME : WORLD_FRAME;
  const start = area.west + (span - width) / 2;
  return { width, west: start < -180 ? start + 360 : start,
    north: clamp((area.south + area.north) / 2 + width / 4, width / 2 - 90, 90) };
}

export function frameViewBox(frame: AreaFrame) {
  return [(frame.west + 180) * 2, (90 - frame.north) * 2, frame.width * 2, frame.width].join(' ');
}

export function areaOutlines(area: SituationArea, frame: AreaFrame) {
  const width = longitudeSpan(area);
  const west = area.west;
  return [west - 360, west, west + 360]
    .filter(x => x < frame.west + frame.width && x + width > frame.west)
    .map(x => ({ x: (x + 180) * 2, y: (90 - area.north) * 2, width: width * 2, height: (area.north - area.south) * 2 }));
}

/** Input is fractional position on the graphic. Clamp pointer captures outside it.
 * Both dragging directions draw the same box. A drag across the centred date line
 * writes the same west > east box as the feed and Alerts. */
type Position = { x: number; y: number };
export function drawnArea(frame: AreaFrame, start: Position, end: Position): SituationArea | null {
  if (![start.x, start.y, end.x, end.y].every(Number.isFinite)) return null;
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const longitude = (x: number) => round(frame.west + clamp(x, 0, 1) * frame.width);
  const latitude = (y: number) => round(frame.north - clamp(y, 0, 1) * frame.width / 2);
  const left = longitude(Math.min(start.x, end.x)), right = longitude(Math.max(start.x, end.x));
  const north = latitude(Math.min(start.y, end.y)), south = latitude(Math.max(start.y, end.y));
  if (north <= south || right <= left) return null;
  if (right - left >= 360) return { north, south, west: -180, east: 180 };
  return { north, south, west: left >= 180 ? round(left - 360) : left, east: right > 180 ? round(right - 360) : right };
}
