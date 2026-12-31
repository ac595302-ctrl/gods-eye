import fs from 'node:fs';
import path from 'node:path';
import { pauseAfter } from '../../../../platform/memory/server/sliceSizer';
import { readBoxedPieces, writeBoxedPieces, type Box, type Piece } from './boxedPieces';
import { drawnOutline, OUTLINE_DETAIL, outlineContains, type Outline, type OutlineDetail, type OutlineLevel } from './naturalEarth';

/** The country and state/province outlines of one Natural Earth revision, ready to use from disk (boxedPieces.ts):
 * simplified rings per detail step as the JSON text the map gets, and full-precision rings to find where a point lies.
 * Written once per revision from the parsed files; about 15 MB together, in the revision's own directory. */

export interface OutlineNames { id: string; name: string; countryIso3: string | null; iso3166_2: string | null; geonamesId: string | null; label: [number, number] | null }
const names = ({ id, name, countryIso3, iso3166_2, geonamesId, label }: OutlineNames): OutlineNames => ({ id, name, countryIso3, iso3166_2, geonamesId, label });
const drawnFile = (directory: string, level: OutlineLevel, detail: OutlineDetail) => path.join(directory, `.outlines-${level}-${detail}.v1.bin`);
const ringsFile = (directory: string, level: OutlineLevel) => path.join(directory, `.outline-rings-${level}.v1.bin`);
/** A ten-millionth of a degree (about a centimetre): finer than the publisher's own accuracy, and it packs well as steps. */
const STEP = 1e7;

/** u32 length of the names, the names, u32 number of rings, their point counts, then every coordinate as an i32 step
 * from the one before it. */
function packRings(outline: Outline) {
  const head = Buffer.from(JSON.stringify(names(outline))), points = outline.rings.reduce((sum, ring) => sum + ring.length / 2, 0);
  const out = Buffer.alloc(8 + head.length + outline.rings.length * 4 + points * 8);
  let at = out.writeUInt32LE(head.length, 0); at += head.copy(out, at); at = out.writeUInt32LE(outline.rings.length, at);
  for (const ring of outline.rings) at = out.writeUInt32LE(ring.length / 2, at);
  for (const ring of outline.rings) { let x = 0, y = 0; for (let point = 0; point < ring.length; point += 2) {
    const nextX = Math.round(ring[point] * STEP), nextY = Math.round(ring[point + 1] * STEP);
    at = out.writeInt32LE((nextX - x) | 0, at); at = out.writeInt32LE((nextY - y) | 0, at); x = nextX; y = nextY; } }
  return out;
}
function unpackRings(bytes: Buffer): OutlineNames & { rings: Float64Array[] } {
  const length = bytes.readUInt32LE(0), head = JSON.parse(bytes.toString('utf8', 4, 4 + length)) as OutlineNames;
  let at = 4 + length; const count = bytes.readUInt32LE(at); at += 4;
  const rings = Array.from({ length: count }, () => { const ring = new Float64Array(bytes.readUInt32LE(at) * 2); at += 4; return ring; });
  for (const ring of rings) { let x = 0, y = 0; for (let point = 0; point < ring.length; point += 2) {
    x = (x + bytes.readInt32LE(at)) | 0; y = (y + bytes.readInt32LE(at + 4)) | 0; at += 8; ring[point] = x / STEP; ring[point + 1] = y / STEP; } }
  return { ...head, rings };
}

export async function writeOutlineFiles(directory: string, revision: string, outlines: Record<OutlineLevel, readonly Outline[]>, pause: () => Promise<void>) {
  const step = pauseAfter(pause);
  for (const level of ['country', 'region'] as const) {
    const drawn = new Map<OutlineDetail, Piece[]>(OUTLINE_DETAIL.map(detail => [detail.id, []]));
    for (const outline of outlines[level]) {
      const shape = drawnOutline(outline), head = JSON.stringify(names(shape)) + '\n';
      for (const detail of OUTLINE_DETAIL) { const rings = shape.rings[detail.id];
        drawn.get(detail.id)!.push({ box: shape.bbox, weight: rings.reduce((sum, ring) => sum + ring.length / 2, 0), bytes: Buffer.from(head + JSON.stringify(rings)) }); }
      await step();
    }
    for (const detail of OUTLINE_DETAIL) { await writeBoxedPieces(drawnFile(directory, level, detail.id), revision, drawn.get(detail.id)!, step); drawn.delete(detail.id); }
    await writeBoxedPieces(ringsFile(directory, level), revision, (function* () { for (const outline of outlines[level]) yield { box: outline.bbox, weight: 0, bytes: packRings(outline) }; })(), step);
  }
}
export const outlineFilesReady = (directory: string) => (['country', 'region'] as const).every(level => fs.existsSync(ringsFile(directory, level)) && OUTLINE_DETAIL.every(detail => fs.existsSync(drawnFile(directory, level, detail.id))));

/** The outlines inside a view, in the publisher's order: each one's names, and its rings as JSON text. */
export function readDrawnOutlines(directory: string, revision: string, level: OutlineLevel, detail: OutlineDetail, view: Box, limits: { features: number; vertices: number }) {
  return readBoxedPieces(drawnFile(directory, level, detail), revision, pieces => {
    const features: Array<OutlineNames & { rings: Buffer }> = [];
    let vertices = 0, truncated = false;
    for (let at = 0; at < pieces.count; at++) {
      if (!pieces.touches(at, view)) continue;
      const count = pieces.weight(at);
      if (features.length >= limits.features || vertices + count > limits.vertices) { truncated = true; break; }
      vertices += count;
      const bytes = pieces.read(at), end = bytes.indexOf(10);
      features.push({ ...JSON.parse(bytes.toString('utf8', 0, end)) as OutlineNames, rings: bytes.subarray(end + 1) });
    }
    return { features, vertices, truncated };
  });
}

/** The first outline that holds the point; null at sea; undefined when the file is not there. */
export function locateOutline(directory: string, revision: string, level: OutlineLevel, lng: number, lat: number): OutlineNames | null | undefined {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  const found = readBoxedPieces(ringsFile(directory, level), revision, pieces => {
    const here = { west: lng, south: lat, east: lng, north: lat };
    for (let at = 0; at < pieces.count; at++) {
      if (!pieces.touches(at, here)) continue;
      const outline = unpackRings(pieces.read(at));
      if (outlineContains({ rings: outline.rings, bbox: [-180, -90, 180, 90] }, lng, lat)) return { outline: names(outline) };
    }
    return { outline: null };
  });
  return found ? found.outline : undefined;
}
