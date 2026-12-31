import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import type { PointLayer } from './pointLayers';
import { pauseAfter } from '../../../../platform/memory/server/sliceSizer';

/** Kontur Population (H3 hexagons, GeoPackage, Web Mercator) read into a point layer of hexagon centres, so the same
 * per-place calculation as the point datasets (placeFigures.ts) can sum population per country and division. The
 * GeoPackage is decompressed to a temporary file next to the retained original, read through a read-only connection
 * and deleted. A hexagon's centre is the centre of its stored envelope; a hexagon's whole population counts for the
 * place its centre lies in, which is an approximation and is labelled as one. */

const R = 6378137;
const toLng = (x: number) => (x / R) * (180 / Math.PI);
const toLat = (y: number) => (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * (180 / Math.PI);

/** GeoPackage binary header (`GP`, version, flags, SRS ID, envelope): the envelope's centre, in the file's SRS. */
export function gpkgEnvelopeCentre(blob: Buffer): [number, number] | null {
  if (blob.length < 8 || blob[0] !== 0x47 || blob[1] !== 0x50) return null;
  const flags = blob[3], little = (flags & 1) === 1, envelope = (flags >> 1) & 7;
  if (envelope < 1 || envelope > 4 || blob.length < 8 + 32) return null;
  const read = (at: number) => little ? blob.readDoubleLE(at) : blob.readDoubleBE(at);
  const minX = read(8), maxX = read(16), minY = read(24), maxY = read(32);
  if (![minX, maxX, minY, maxY].every(Number.isFinite)) return null;
  return [(minX + maxX) / 2, (minY + maxY) / 2];
}

export async function readKonturHexes(gzipFile: string, revision: string, resolution: string, pause: () => Promise<void>): Promise<PointLayer> {
  const temporary = path.join(path.dirname(gzipFile), `.decompressed-${path.basename(gzipFile, '.gz')}`);
  await pipeline(fs.createReadStream(gzipFile), createGunzip(), fs.createWriteStream(temporary));
  const db = new Database(temporary, { readonly: true, fileMustExist: true });
  try {
    const srs = (db.prepare("SELECT srs_id FROM gpkg_contents WHERE table_name = 'population'").get() as { srs_id?: number } | undefined)?.srs_id;
    if (srs !== 3857) throw Error(`Kontur population uses SRS ${srs}; only EPSG:3857 is read.`);
    // The row count the GeoPackage writer recorded (a COUNT(*) here scans the whole file: 7 s for resolution 6).
    // Arrays grow if the recorded count is missing or short.
    let total = 0;
    try { total = Number((db.prepare("SELECT feature_count n FROM gpkg_ogr_contents WHERE table_name = 'population'").get() as { n?: number } | undefined)?.n) || 0; } catch { total = 0; }
    let lng = new Float32Array(Math.max(1024, total)), lat = new Float32Array(lng.length), size = new Float32Array(lng.length);
    const grow = () => { const next = (array: Float32Array) => { const out = new Float32Array(array.length * 2); out.set(array); return out; }; lng = next(lng); lat = next(lat); size = next(size); };
    let count = 0, unplaced = 0;
    const step = pauseAfter(pause);
    for (const row of db.prepare('SELECT population, geom FROM population').iterate() as Iterable<{ population: number; geom: Buffer }>) {
      const centre = gpkgEnvelopeCentre(row.geom);
      if (!centre || !Number.isFinite(row.population)) { unplaced += 1; continue; }
      if (count === lng.length) grow();
      lng[count] = toLng(centre[0]); lat[count] = toLat(centre[1]); size[count] = row.population;
      count += 1;
      if (count % 256 === 0) await step();
    }
    // Hexagon IDs and labels are not kept: this layer feeds the per-place sums only.
    return { id: 'population', datasetId: 'kontur-population', revision: `${revision}:${resolution}`, count, unplaced,
      lng: lng.subarray(0, count), lat: lat.subarray(0, count), kind: new Uint8Array(count), kinds: ['hexagon'], size: size.subarray(0, count), sizeUnit: 'people',
      year: new Int16Array(count).fill(2023), ids: [], labels: [], country: [], region: [], detail: {} };
  } finally {
    db.close();
    fs.rmSync(temporary, { force: true });
  }
}
