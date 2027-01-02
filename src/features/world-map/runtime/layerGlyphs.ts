/** Which layer records the overlay draws as symbols, how large, and where they stand: the same rules for the drawing,
 * the click and the hover label, without three.js. */
export type LayerGlyphRow = { id: string; lat: number; lng: number; altitude: number; /** Its altitude is above the ground, not above the sea. */ ground: boolean;
  /** Its symbol on the sheet: kind, colour and count. */ key: string; color: string; symbol?: number; count?: number; heading?: number };
export type GlyphView = { range: number; center: { lat: number; lng: number } };

/** Farther than this, a record is a dot; nearer, its layer's symbol. */
export const GLYPH_DOT_RANGE = 4_000_000;
/** Nearer than this, records around the view's centre are the map's own markers: they follow the terrain and stand
 * behind buildings. The overlay knows the ground only under the view's centre. */
export const GLYPH_MARKER_RANGE = 60_000;
const step = (value: number, from: number, to: number) => Math.max(0, Math.min(1, (value - from) / (to - from)));
/** CSS pixels, by how far the camera is. */
export const glyphDotSize = (range: number) => 9 - 2 * step(range, GLYPH_DOT_RANGE, 16_000_000);
export const glyphSymbolSize = (range: number) => 27 - 9 * step(Math.log10(Math.max(1, range)), 5, Math.log10(GLYPH_DOT_RANGE));

function metresApart(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const turn = ((b.lng - a.lng + 540) % 360) - 180;
  return Math.hypot((b.lat - a.lat) * 111_320, turn * 111_320 * Math.cos(a.lat * Math.PI / 180));
}
export function needsMapMarker(at: { lat: number; lng: number }, view: GlyphView | null) {
  return Boolean(view && view.range > 0 && view.range < GLYPH_MARKER_RANGE && metresApart(view.center, at) < Math.max(5_000, view.range * 1.6));
}
/** The ground's height under the view's centre, which the map gives as the centre's altitude; nothing from far away. */
export function groundUnder(map: { center?: { altitude?: number } | null; range?: number } | null | undefined) {
  const altitude = map?.center?.altitude, range = map?.range ?? Infinity;
  return typeof altitude === 'number' && Number.isFinite(altitude) && range < 600_000 ? Math.max(-500, Math.min(9_000, altitude)) : 0;
}
/** The same list object when nothing in it changed, so a render of the globe does not build the drawing again. */
export function sameGlyphRows(before: readonly LayerGlyphRow[], after: readonly LayerGlyphRow[]) {
  return before.length === after.length && before.every((row, index) => { const other = after[index]; return row.id === other.id && row.lat === other.lat && row.lng === other.lng && row.altitude === other.altitude && row.key === other.key && row.symbol === other.symbol && row.heading === other.heading && row.ground === other.ground; });
}
