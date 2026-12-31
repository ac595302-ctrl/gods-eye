import { findZipEntry, listZipEntries, readZipEntry } from './zipEntries';
import { readShapefile } from './shapefile';

/** Natural Earth 1:10m countries (admin-0) and states/provinces (admin-1) as outlines: identity codes that join each
 * outline to its Unified Memory place (ISO 3166-1 alpha-3 for countries; GeoNames ID and ISO 3166-2 for divisions),
 * full-precision rings for locating points, and simplified rings for drawing. Natural Earth is public domain;
 * "Made with Natural Earth" is shown with the outlines. Coordinates are WGS 84 longitude/latitude. */

export type OutlineLevel = 'country' | 'region';
export interface Outline {
  id: string; level: OutlineLevel; name: string;
  /** ISO 3166-1 alpha-3 of the country it belongs to (its own code for a country). */
  countryIso3: string | null;
  /** ISO 3166-2 code of a division (for example US-TX). */
  iso3166_2: string | null;
  geonamesId: string | null; wikidata: string | null; type: string | null;
  label: [number, number] | null; areaKm2: number | null;
  bbox: [number, number, number, number];
  rings: Float64Array[];
}

const text = (value: unknown) => typeof value === 'string' && value.trim() && value.trim() !== '-99' ? value.trim() : null;
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;

export function readNaturalEarthOutlines(zip: Buffer, level: OutlineLevel): Outline[] {
  const entries = listZipEntries(zip, { entries: 32 });
  const shp = findZipEntry(entries, /\.shp$/), dbf = findZipEntry(entries, /\.dbf$/);
  if (!shp || !dbf) throw Error('The Natural Earth archive has no shapefile.');
  const outlines: Outline[] = [];
  for (const feature of readShapefile(readZipEntry(zip, shp), readZipEntry(zip, dbf))) {
    const g = feature.geometry;
    if (g.type !== 'polygon' || !g.rings.length) continue;
    const p = feature.properties;
    if (level === 'country') {
      const iso3 = text(p.ISO_A3_EH) || text(p.ISO_A3);
      const labelX = number(p.LABEL_X), labelY = number(p.LABEL_Y);
      outlines.push({ id: `ne-admin0:${text(p.ADM0_A3) || feature.index}`, level, name: text(p.NAME_LONG) || text(p.NAME) || text(p.ADMIN) || `Country ${feature.index}`,
        countryIso3: iso3 && /^[A-Z]{3}$/.test(iso3) ? iso3 : null, iso3166_2: null, geonamesId: null, wikidata: text(p.WIKIDATAID), type: text(p.TYPE),
        label: labelX !== null && labelY !== null ? [labelX, labelY] : null, areaKm2: null, bbox: g.bbox, rings: g.rings });
    } else {
      const gn = number(p.gn_id), lat = number(p.latitude), lng = number(p.longitude), adm0 = text(p.adm0_a3);
      outlines.push({ id: `ne-admin1:${text(p.adm1_code) || feature.index}`, level, name: text(p.name) || text(p.name_en) || `Division ${feature.index}`,
        countryIso3: adm0 && /^[A-Z]{3}$/.test(adm0) ? adm0 : null, iso3166_2: text(p.iso_3166_2), geonamesId: gn && gn > 0 ? String(Math.round(gn)) : null,
        wikidata: text(p.wikidataid), type: text(p.type_en), label: lat !== null && lng !== null ? [lng, lat] : null, areaKm2: number(p.area_sqkm),
        bbox: g.bbox, rings: g.rings });
    }
  }
  return outlines;
}

/** Douglas-Peucker on one ring (x,y interleaved), iterative; keeps the first and last point. */
export function simplifyRing(ring: Float64Array, tolerance: number): Float64Array {
  const count = ring.length / 2;
  if (count <= 4 || tolerance <= 0) return ring;
  const keep = new Uint8Array(count);
  keep[0] = 1; keep[count - 1] = 1;
  const stack: number[] = [0, count - 1];
  const limit = tolerance * tolerance;
  while (stack.length) {
    const last = stack.pop()!, first = stack.pop()!;
    const ax = ring[first * 2], ay = ring[first * 2 + 1], bx = ring[last * 2], by = ring[last * 2 + 1];
    const dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
    let worst = -1, index = -1;
    for (let point = first + 1; point < last; point++) {
      const px = ring[point * 2] - ax, py = ring[point * 2 + 1] - ay;
      let distance: number;
      if (length === 0) distance = px * px + py * py;
      else { const t = Math.max(0, Math.min(1, (px * dx + py * dy) / length)); const ex = px - t * dx, ey = py - t * dy; distance = ex * ex + ey * ey; }
      if (distance > worst) { worst = distance; index = point; }
    }
    if (worst > limit && index > 0) { keep[index] = 1; stack.push(first, index, index, last); }
  }
  let kept = 0;
  for (let point = 0; point < count; point++) kept += keep[point];
  const out = new Float64Array(kept * 2);
  for (let point = 0, at = 0; point < count; point++) if (keep[point]) { out[at++] = ring[point * 2]; out[at++] = ring[point * 2 + 1]; }
  return out;
}

/** Even-odd point-in-polygon over all rings of one outline (holes subtract by the same rule). */
export function outlineContains(outline: Pick<Outline, 'rings' | 'bbox'>, lng: number, lat: number) {
  const [w, s, e, n] = outline.bbox;
  if (lng < w || lng > e || lat < s || lat > n) return false;
  let inside = false;
  for (const ring of outline.rings) {
    const count = ring.length / 2;
    for (let i = 0, j = count - 1; i < count; j = i++) {
      const xi = ring[i * 2], yi = ring[i * 2 + 1], xj = ring[j * 2], yj = ring[j * 2 + 1];
      if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** Which outline a point lies in, through a one-degree grid of candidate outlines. A point on no outline (sea, or a
 * gap in the source) returns null; it is never snapped to the nearest one. */
export class OutlineIndex {
  private readonly cells = new Map<number, number[]>();
  constructor(readonly outlines: readonly Outline[]) {
    outlines.forEach((outline, index) => {
      const [w, s, e, n] = outline.bbox;
      for (let x = Math.floor(w); x <= Math.floor(e); x++) for (let y = Math.floor(s); y <= Math.floor(n); y++) {
        const key = (x + 180) * 1000 + (y + 90);
        const list = this.cells.get(key);
        if (list) list.push(index); else this.cells.set(key, [index]);
      }
    });
  }
  locate(lng: number, lat: number): Outline | null {
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    const list = this.cells.get((Math.floor(lng) + 180) * 1000 + (Math.floor(lat) + 90));
    if (!list) return null;
    for (const index of list) if (outlineContains(this.outlines[index], lng, lat)) return this.outlines[index];
    return null;
  }
}

/** Simplified rings for drawing at three detail levels (degrees): whole globe, continent, country. Rings that fall
 * below four points at a level are dropped at that level only. */
export const OUTLINE_DETAIL = [{ id: 'globe', tolerance: 0.05 }, { id: 'continent', tolerance: 0.01 }, { id: 'country', tolerance: 0.002 }] as const;
export type OutlineDetail = typeof OUTLINE_DETAIL[number]['id'];
export interface DrawnOutline { id: string; level: OutlineLevel; name: string; countryIso3: string | null; iso3166_2: string | null; geonamesId: string | null;
  bbox: [number, number, number, number]; label: [number, number] | null; rings: Record<OutlineDetail, number[][]> }

export function drawnOutline(outline: Outline): DrawnOutline {
  const rings = {} as Record<OutlineDetail, number[][]>;
  for (const detail of OUTLINE_DETAIL) {
    rings[detail.id] = outline.rings.map(ring => simplifyRing(ring, detail.tolerance)).filter(ring => ring.length >= 8)
      .map(ring => Array.from(ring, value => Math.round(value * 1e4) / 1e4));
  }
  return { id: outline.id, level: outline.level, name: outline.name, countryIso3: outline.countryIso3, iso3166_2: outline.iso3166_2, geonamesId: outline.geonamesId,
    bbox: outline.bbox.map(value => Math.round(value * 1e4) / 1e4) as DrawnOutline['bbox'], label: outline.label, rings };
}
