import type { NewsGeoPoint } from '../runtime/geographic-data/newsGeoExtraction';
import type { PinnedCamera } from './cameraCard';
import type { ScreenPoint } from '../runtime/mapProjection';

export type CloseMapLevel = 'district' | 'street' | 'junction';
export const CLOSE_MAP_RANGE = 25_000;
export function closeMapLevel(range: number): CloseMapLevel | null {
  if (!Number.isFinite(range) || range <= 0 || range > CLOSE_MAP_RANGE) return null;
  return range <= 700 ? 'junction' : range <= 2_000 ? 'street' : 'district';
}

/** Only source-supported coordinates and deliberate operator pins can mark a specific spot. */
export function newsHasSpot(point: NewsGeoPoint) {
  return point.geoPrecision === 'coordinates' || (point.geoMethod === 'manual-pin' && !point.geoPrecision);
}
export function newsLocationLabel(point: NewsGeoPoint) {
  if (point.geoMethod === 'manual-pin' && !point.geoPrecision) return 'Pinned location';
  if (point.geoPrecision === 'coordinates') return 'Reported coordinates';
  if (point.geoPrecision === 'city') return 'City-level location';
  if (point.geoPrecision === 'region') return 'Region-level location';
  return 'Approximate location';
}
export type CloseMapEntry =
  | { id: string; lat: number; lng: number; kind: 'camera'; camera: PinnedCamera; onSelect(): void }
  | { id: string; lat: number; lng: number; kind: 'news'; news: NewsGeoPoint; onSelect(): void };
export type Box = { left: number; top: number; right: number; bottom: number };
export type PreviewPlacement = { entry: CloseMapEntry; at: ScreenPoint; box?: Box; connector?: { x: number; y: number } };
export const PREVIEW_CARD_SIZE = {
  district: { camera: { width: 218, height: 220 }, news: { width: 260, height: 138 } },
  street: { camera: { width: 228, height: 224 }, news: { width: 270, height: 138 } },
  junction: { camera: { width: 300, height: 272 }, news: { width: 285, height: 144 } },
};
const caps = { district: { camera: 3, news: 2 }, street: { camera: 2, news: 2 }, junction: { camera: 1, news: 1 } };
const intersects = (a: Box, b: Box, gap = 8) => a.left < b.right + gap && a.right > b.left - gap && a.top < b.bottom + gap && a.bottom > b.top - gap;
const contains = (outer: Box, inner: Box) => inner.left >= outer.left && inner.right <= outer.right && inner.top >= outer.top && inner.bottom <= outer.bottom;
const pointBox = ({ x, y }: ScreenPoint, r = 15): Box => ({ left: x - r, right: x + r, top: y - r, bottom: y + r });
function connector(at: ScreenPoint, box: Box) {
  return { x: Math.max(box.left, Math.min(box.right, at.x)), y: Math.max(box.top, Math.min(box.bottom, at.y)) };
}

/** Choose a small number of readable anchored cards and nonoverlapping compact markers. The
 * location never moves to fit a card. Cards can be offset with a leader or dropped back to an icon. */
export function planCloseMapPreview(entries: readonly CloseMapEntry[], level: CloseMapLevel,
  project: (lat: number, lng: number) => ScreenPoint | null, bounds: Box, allowCameraCards = true, lite = false): PreviewPlacement[] {
  if (bounds.right - bounds.left < 40 || bounds.bottom - bounds.top < 40) return [];
  const center = { x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2 };
  const seen = new Set<string>();
  const visible = entries.flatMap(entry => {
    if (seen.has(entry.id) || (entry.kind === 'news' && !newsHasSpot(entry.news))) return [];
    seen.add(entry.id);
    const at = project(entry.lat, entry.lng);
    return at && contains(bounds, pointBox(at)) ? [{ entry, at, distance: Math.hypot(at.x - center.x, at.y - center.y) }] : [];
  }).sort((a, b) => a.distance - b.distance || a.entry.id.localeCompare(b.entry.id));
  const cards: PreviewPlacement[] = [], occupied: Box[] = [];
  const chosen = new Set<string>();
  const counts = { camera: 0, news: 0 };
  // Reserve the nearest point of each kind and give those two cards an equal opportunity for a slot.
  const first = [visible.find(item => item.entry.kind === 'news'), visible.find(item => item.entry.kind === 'camera')].filter(item => item !== undefined);
  const ranked = [...first, ...visible.filter(item => !first.includes(item))];
  for (const item of ranked) {
    const { entry, at } = item;
    if (counts[entry.kind] >= (lite && entry.kind === 'camera' ? Math.min(2,caps[level].camera) : caps[level][entry.kind]) || (entry.kind === 'camera' && !allowCameraCards)) continue;
    if (occupied.some(box => intersects(box, pointBox(at), 4))) continue;
    const available = bounds.right - bounds.left;
    const natural = PREVIEW_CARD_SIZE[level][entry.kind];
    const width = Math.min(natural.width, Math.max(176, available * .48)), height = natural.height;
    const gap = 32, preferRight = at.x < center.x;
    const side = (right: boolean, top: number): Box => {
      const left = right ? at.x + gap : at.x - gap - width;
      return { left, right: left + width, top, bottom: top + height };
    };
    const vertical = (below: boolean): Box => {
      const left = at.x - width / 2, top = below ? at.y + gap : at.y - gap - height;
      return { left, right: left + width, top, bottom: top + height };
    };
    const candidates = [side(preferRight, at.y - height / 2), side(!preferRight, at.y - height / 2),
      side(preferRight, at.y - height + 16), side(!preferRight, at.y - height + 16),
      side(preferRight, at.y - 16), side(!preferRight, at.y - 16), vertical(at.y < center.y), vertical(at.y >= center.y)];
    const box = candidates.find(candidate => contains(bounds, candidate) && !occupied.some(other => intersects(other, candidate, 14)) && !first.some(other => other !== item && intersects(pointBox(other.at), candidate, 5)));
    if (!box) continue;
    cards.push({ entry, at, box, connector: connector(at, box) });
    chosen.add(entry.id); counts[entry.kind]++;
    occupied.push(box, pointBox(at));
  }
  const markers: PreviewPlacement[] = [];
  for (const { entry, at } of visible) {
    if (chosen.has(entry.id) || markers.length >= 44) continue;
    const box = pointBox(at);
    if (occupied.some(other => intersects(other, box, 6))) continue;
    markers.push({ entry, at }); occupied.push(box);
  }
  return [...markers, ...cards];
}
