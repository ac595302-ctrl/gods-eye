import { WORLD_LAND_PATHS } from './worldLand';

/** The view of the overview's news map (owner, 23 Dec 2026: "in Europe there's a lot of clustered dots together. And I
 * can't scroll on it either"). Pure geometry: the drawing's own units (720 wide, Mercator, so Europe has more room), a view
 * that zooms and moves inside the world, marks that lie on each other joined into one, and names where they fit. */
export const MAP_WIDTH = 720, MOST_ZOOM = 28;
const RADIUS = MAP_WIDTH / (2 * Math.PI);
const down = (lat: number) => -RADIUS * Math.log(Math.tan(Math.PI / 4 + Math.max(-80, Math.min(84, lat)) * Math.PI / 360));
const TOP = down(75), BOTTOM = down(-56);
export const MAP_HEIGHT = BOTTOM - TOP;

export interface MapView { x: number; y: number; k: number }
export interface MapPoint { x: number; y: number }
export const WHOLE: MapView = { x: MAP_WIDTH / 2, y: MAP_HEIGHT / 2, k: 1 };
export const atPlace = (place: { lat: number; lng: number }): MapPoint => ({ x: (place.lng + 180) * 2, y: down(place.lat) - TOP });

/** Never past the edge of the world, never smaller than it. */
export function insideWorld({ x, y, k }: MapView): MapView {
  const zoom = Math.max(1, Math.min(MOST_ZOOM, k)), w = MAP_WIDTH / zoom / 2, h = MAP_HEIGHT / zoom / 2;
  return { x: Math.max(w, Math.min(MAP_WIDTH - w, x)), y: Math.max(h, Math.min(MAP_HEIGHT - h, y)), k: zoom };
}
/** Zooms, and what is under `at` stays under it. */
export function zoomAt(view: MapView, at: MapPoint, factor: number): MapView {
  const k = Math.max(1, Math.min(MOST_ZOOM, view.k * factor)), left = view.k / k;
  return insideWorld({ x: at.x - (at.x - view.x) * left, y: at.y - (at.y - view.y) * left, k });
}
/** A view that holds all these points with room around them. */
export function viewOf(points: readonly MapPoint[], most = 9): MapView {
  if (!points.length) return WHOLE;
  const xs = points.map(point => point.x), ys = points.map(point => point.y);
  const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
  return insideWorld({ x: (left + right) / 2, y: (top + bottom) / 2, k: Math.min(most, MAP_WIDTH / Math.max(1, (right - left) * 1.7), MAP_HEIGHT / Math.max(1, (bottom - top) * 1.9)) });
}

export interface MapMark<T> { key: string; items: T[]; count: number; x: number; y: number; r: number }
/** Keep a place, a combined mark and the corresponding count in the same scale. */
export const storyVolume = (count: number) => count >= 5 ? 'high' : count > 1 ? 'medium' : 'single';
export const markRadius = (count: number) => count < 2 ? 6 : Math.min(19, 8.5 + 1.9 * Math.sqrt(count));
/** Marks on the screen: `px` is how many screen points one unit of the drawing has. Marks that would touch become one. */
export function marksOf<T extends { key: string; lat: number; lng: number; count: number }>(places: readonly T[], view: MapView, px: number): MapMark<T>[] {
  const marks = places.map(place => { const at = atPlace(place); return { key: place.key, items: [place], count: place.count, x: (at.x - view.x) * view.k * px, y: (at.y - view.y) * view.k * px, r: markRadius(place.count) }; });
  for (let joined = true; joined;) {
    joined = false;
    marks.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
    for (let i = 0; i < marks.length && !joined; i++) for (let j = i + 1; j < marks.length; j++) {
      const a = marks[i], b = marks[j];
      if (Math.hypot(a.x - b.x, a.y - b.y) >= a.r + b.r + 1) continue;
      const count = a.count + b.count;
      marks[i] = { key: a.key, items: [...a.items, ...b.items], count, x: (a.x * a.count + b.x * b.count) / count, y: (a.y * a.count + b.y * b.count) / count, r: markRadius(count) };
      marks.splice(j, 1); joined = true; break;
    }
  }
  return marks;
}
/** The names that fit beside their marks, right or left, without lying on a mark, a name or the edge. */
export function namesOf<T extends { label: string }>(marks: readonly MapMark<T>[], width: number, height: number, most = 9): Array<{ key: string; text: string; x: number; y: number; end: boolean }> {
  const taken = marks.map(mark => [mark.x - mark.r, mark.y - mark.r, mark.x + mark.r, mark.y + mark.r]), names: ReturnType<typeof namesOf> = [];
  for (const mark of marks) {
    if (names.length >= most) break;
    const text = mark.items.length === 1 ? mark.items[0].label.split(',')[0] : '';
    if (!text || text.length > 22) continue;
    const wide = text.length * 6.3 + 4;
    for (const end of [false, true]) {
      const x = end ? mark.x - mark.r - 5 : mark.x + mark.r + 5, box = [end ? x - wide : x, mark.y - 8, end ? x : x + wide, mark.y + 8];
      if (box[0] < -width / 2 + 4 || box[2] > width / 2 - 4 || box[1] < -height / 2 + 2 || box[3] > height / 2 - 2) continue;
      if (taken.some(other => box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1])) continue;
      taken.push(box); names.push({ key: mark.key, text, x, y: mark.y, end }); break;
    }
  }
  return names;
}

let land = '';
/** The land in this map's drawing, made once from the equirectangular outline. Antarctica is below the picture. */
export function mapLand(): string {
  if (land) return land;
  for (const path of WORLD_LAND_PATHS) {
    let seen = false;
    const drawn = path.replace(/(-?[\d.]+),(-?[\d.]+)/g, (_whole, x: string, y: string) => { const lat = 90 - Number(y) / 2; if (lat > -58) seen = true; return `${x},${(down(lat) - TOP).toFixed(1)}`; });
    if (seen) land += drawn;
  }
  return land;
}
