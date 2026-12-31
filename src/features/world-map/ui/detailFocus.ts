import { validMapCoordinate } from './layerAdapters';

export type MapDetailFocus = { lat: number; lng: number; range: number };
export function settledMapDetailFocus(center: unknown, range: unknown): MapDetailFocus | null {
  const position = center as { lat?: unknown; lng?: unknown } | null;
  if (!position || !validMapCoordinate(position.lat, position.lng) || typeof range !== 'number' || !Number.isFinite(range) || range <= 0 || range > 300_000) return null;
  return { lat: Number(position.lat), lng: Number(position.lng), range };
}
/** Whether the settled view centre moved enough to rebuild what is drawn for it (contour tiles, world datasets, flight
 * focus, the readout). The step is a share of the view, 8% of the range in degrees of arc, never more than 0.5°. A fixed
 * 0.5° step (about 55 km) was wider than a regional view: panning 20 km at a 40 km range kept the old centre, so the
 * contours were drawn for a place no longer on screen (29 Nov 2026). */
export function viewCentreMoved(previous: { lat: number; lng: number }, next: { lat: number; lng: number }, range: number) {
  const span = Number.isFinite(range) && range > 0 ? range : 20_000_000;
  const step = Math.min(.5, Math.max(.0005, span / 111_320 * .08));
  const east = Math.abs(((next.lng - previous.lng + 540) % 360) - 180) * Math.cos(next.lat * Math.PI / 180);
  return Math.abs(next.lat - previous.lat) >= step || east >= step;
}
export function detailDistanceKm(position: { lat: number; lng: number }, target: { lat: number; lng: number }) {
  const radians = Math.PI / 180;
  const latitude = (position.lat - target.lat) * radians;
  const longitude = (position.lng - target.lng) * radians;
  const a = Math.sin(latitude / 2) ** 2 + Math.cos(position.lat * radians) * Math.cos(target.lat * radians) * Math.sin(longitude / 2) ** 2;
  return 12_742 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
}

/** A fast district must not consume the entire broad-view camera budget. */
export function selectDistrictBalancedCameras<T extends { districtCode: string }>(rows: T[], limit: number): T[] {
  if (rows.length <= limit) return rows.slice();
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.districtCode);
    if (group) group.push(row); else groups.set(row.districtCode, [row]);
  }
  const districts = [...groups.keys()].sort();
  const selected: T[] = [];
  for (let index = 0; selected.length < limit; index++) {
    let added = false;
    for (const district of districts) {
      const row = groups.get(district)![index];
      if (row && selected.length < limit) { selected.push(row); added = true; }
    }
    if (!added) break;
  }
  return selected;
}

/** Reserve detail slots near a settled city view; retain the broad-view selection
 * in remaining slots. This changes rendering priority, never the source inventory. */
export function selectMapDetails<T>(rows: T[], limit: number, focus: MapDetailFocus | null, baseline: (rows: T[], limit: number) => T[], position: (row: T) => { lat: number; lng: number }, key: (row: T) => string): T[] {
  if (!focus || rows.length <= limit) return baseline(rows, limit);
  const radius = Math.max(15, focus.range / 1000);
  // A degree of latitude is over 111 km on this sphere. Reject distant rows before the
  // great-circle calculation and keep only nearby candidates, even for a global flight feed.
  // Longitude alone has no such lower bound near a pole or across the date line.
  const candidates: { row: T; distance: number }[] = [];
  for (const row of rows) {
    const at = position(row);
    if (Math.abs(at.lat - focus.lat) * 111 > radius) continue;
    const distance = detailDistanceKm(at, focus);
    if (Number.isFinite(distance) && distance <= radius) candidates.push({ row, distance });
  }
  const nearby = candidates.sort((a, b) => a.distance - b.distance)
    .slice(0, Math.ceil(limit * .65)).map(item => item.row);
  if (!nearby.length) return baseline(rows, limit);
  const ids = new Set(nearby.map(key));
  return [...nearby, ...baseline(rows.filter(row => !ids.has(key(row))), limit - nearby.length)];
}

/** At most one marker per screen cell, about 1/36 of the view across, and one per aircraft. Dense airspace piled
 * hundreds of overlapping markers and models into one spot and stalled the globe (owner, 23 Nov 2026). Rows keep
 * their priority order; only rendering is thinned, never the source inventory. */
export function thinByMapCell<T>(rows: T[], rangeMetres: number | null | undefined, position: (row: T) => { lat: number; lng: number }, key: (row: T) => string): T[] {
  const cell = Math.max(0.02, (typeof rangeMetres === 'number' && rangeMetres > 0 ? rangeMetres : 20_000_000) / 111_000 / 36);
  const cells = new Set<string>(), keys = new Set<string>(), out: T[] = [];
  for (const row of rows) {
    const id = key(row), at = position(row);
    if (!id || keys.has(id) || !Number.isFinite(at.lat) || !Number.isFinite(at.lng)) continue;
    const bucket = Math.floor(at.lat / cell) + ':' + Math.floor(at.lng / (cell / Math.max(0.2, Math.cos(at.lat * Math.PI / 180))));
    if (cells.has(bucket)) continue;
    cells.add(bucket); keys.add(id); out.push(row);
  }
  return out;
}
