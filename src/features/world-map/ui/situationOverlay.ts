import { publicSituationUrl, type SituationArea } from '../contracts/situationFilter';
import type { GeoMediaItem } from './components/useGeoFeedMedia';

// A watch is a set of rectangular search extents. Never connect separate
// locations or imply that a saved extent is restricted airspace.
export function watchDashes(areas: readonly SituationArea[]) {
  const lines: number[][] = [];
  for (const { west, south, east, north } of areas) {
    const span = east >= west ? east - west : east + 360 - west;
    const horizontal = Math.min(180, Math.max(26, Math.ceil(span * 2)));
    const vertical = Math.min(90, Math.max(12, Math.ceil((north - south) * 2)));
    for (const lat of [south, north]) {
      for (let i = 0; i < horizontal; i++) {
        const start = west + span * i / horizontal;
        const end = west + span * (i + .63) / horizontal;
        if (start < 180) lines.push([start, lat, Math.min(180, end), lat]);
        if (end > 180) lines.push([Math.max(-180, start - 360), lat, end - 360, lat]);
      }
    }
    if (span < 360) for (const lng of [west, east]) {
      for (let i = 0; i < vertical; i++) {
        lines.push([lng, south + (north - south) * i / vertical, lng, south + (north - south) * (i + .63) / vertical]);
      }
    }
  }
  return lines;
}

// Keep one most recent, dated public mention per resolved location. A
// publisher's home, or the centroid of a country, cannot locate a post.
export function postLocations(posts: readonly GeoMediaItem[], now = Date.now()) {
  const seen = new Set<string>();
  return posts.flatMap(post => {
    const { place } = post;
    const link = publicSituationUrl(post.url);
    const time = Date.parse(post.at || '');
    if (post.kind !== 'social' || !link || !place || place.basis !== 'words' || place.approximate ||
      !Number.isFinite(time) || time > now || now - time > 86400000 ||
      !Number.isFinite(place.lat) || Math.abs(place.lat) > 90 || !Number.isFinite(place.lng) || Math.abs(place.lng) > 180) return [];
    const key = [place.lat.toFixed(3), place.lng.toFixed(3)].join(',');
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ post, place, link }];
  }).slice(0, 6);
}

type Box = { left: number; top: number; right: number; bottom: number };
type Anchor = { x: number; y: number };
export type MapInsets = { left: number; right: number; bottom: number };
export function postSlot(anchor: Anchor, size: { width: number; height: number }, inset: MapInsets, occupied: readonly Box[]) {
  const x = Math.round(anchor.x), y = Math.round(anchor.y);
  if (x < inset.left || x > size.width - inset.right || y < 90 || y > size.height - inset.bottom) return;
  // News cards sit above the location. Try the two diagonals below it,
  // then leave the post in the rail when neither fits.
  for (const flip of [false, true]) {
    const left = flip ? x - 192 : x + 16;
    const top = y + 16, right = left + 176, bottom = top + 50;
    if (left < inset.left + 6 || right > size.width - inset.right - 6 || bottom > size.height - Math.max(82, inset.bottom)) continue;
    if (occupied.some(b => b.left < right + 6 && b.right > left - 6 && b.top < bottom + 6 && b.bottom > top - 6)) continue;
    return { left, top, right, bottom, flip };
  }
}
