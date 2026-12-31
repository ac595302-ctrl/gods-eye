import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { FetchUrl } from './datasetStore';

/** Ground elevation for a box, from public terrain tiles (owner approval, 28 Nov 2026: "Stream terrain tiles"): Tilezen's
 * Terrarium tiles on AWS Open Data, 256 x 256 PNGs whose colour encodes metres, (R x 256 + G + B / 256) - 32768. Only the
 * tiles a scene shows are fetched; they are kept on disk (rebuildable projection, at most `maxBytes`, least recently used
 * removed first) and never revalidated (the set has not changed since 2017). A box is answered as a grid of metres in
 * longitude and latitude steps, sampled bilinearly in the tiles' own pixels. Nothing here calls a model. */

export const TERRAIN_TILE_URL = (z: number, x: number, y: number) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
export const TERRAIN_ATTRIBUTION = 'Elevation: Tilezen terrain tiles on AWS Open Data (Mapzen), from USGS 3DEP, SRTM, GMTED2010, ETOPO1 and national elevation models listed by Tilezen';
export const TERRAIN_USER_AGENT = 'GodsEyeDesktop/1.0 (local research app; terrain)';
const MAX_TILES = 16, MAX_ZOOM = 12, MAX_COLUMNS = 256, FAILURE_MS = 10 * 60_000;
/** Finer tiles come from land surveys that store the water beside a coast as 0 or 1 m. This zoom still has the sea floor. */
const SEA_ZOOM = 8, SURVEYED_WATER_M = 1.5, SEA_FLOOR_M = -3;

export type TerrainBox = { west: number; south: number; east: number; north: number };
export type TerrainGrid = TerrainBox & { columns: number; rows: number; zoom: number; tiles: number; missingTiles: number; min: number; max: number; metres: Float32Array };

/** 8-bit RGB or RGBA, not interlaced: the only form terrain tiles take. Anything else is refused, not guessed. */
export function decodePng(bytes: Buffer): { width: number; height: number; channels: number; pixels: Uint8Array } {
  if (bytes.length < 33 || bytes.readUInt32BE(0) !== 0x89504e47 || bytes.readUInt32BE(4) !== 0x0d0a1a0a) throw Error('Not a PNG file.');
  let width = 0, height = 0, channels = 0;
  const data: Buffer[] = [];
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(at), type = bytes.toString('latin1', at + 4, at + 8), body = bytes.subarray(at + 8, at + 8 + length);
    if (body.length !== length) throw Error('The PNG file is cut short.');
    if (type === 'IHDR') {
      width = body.readUInt32BE(0); height = body.readUInt32BE(4);
      const depth = body[8], colour = body[9], interlace = body[12];
      if (depth !== 8 || (colour !== 2 && colour !== 6) || interlace !== 0) throw Error('Unsupported PNG form.');
      channels = colour === 2 ? 3 : 4;
      if (!width || !height || width > 4096 || height > 4096) throw Error('Unsupported PNG size.');
    } else if (type === 'IDAT') data.push(body);
    else if (type === 'IEND') break;
    at += 12 + length;
  }
  if (!channels) throw Error('The PNG file has no header.');
  const raw = zlib.inflateSync(Buffer.concat(data)), stride = width * channels;
  if (raw.length !== (stride + 1) * height) throw Error('The PNG image data has the wrong size.');
  const pixels = new Uint8Array(stride * height);
  for (let row = 0; row < height; row++) {
    const filter = raw[row * (stride + 1)], line = raw.subarray(row * (stride + 1) + 1, (row + 1) * (stride + 1)), out = row * stride, previous = out - stride;
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? pixels[out + i - channels] : 0, up = row ? pixels[previous + i] : 0, corner = row && i >= channels ? pixels[previous + i - channels] : 0;
      let value = line[i];
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += (left + up) >> 1;
      else if (filter === 4) { const p = left + up - corner, pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - corner); value += pa <= pb && pa <= pc ? left : pb <= pc ? up : corner; }
      else if (filter !== 0) throw Error('Unknown PNG filter.');
      pixels[out + i] = value & 255;
    }
  }
  return { width, height, channels, pixels };
}

/** A Terrarium tile's metres, row by row from its north-west corner. */
export function terrariumMetres(png: ReturnType<typeof decodePng>) {
  const metres = new Float32Array(png.width * png.height);
  for (let i = 0, p = 0; i < metres.length; i++, p += png.channels) metres[i] = png.pixels[p] * 256 + png.pixels[p + 1] + png.pixels[p + 2] / 256 - 32768;
  return metres;
}

const tileX = (lng: number, z: number) => (lng + 180) / 360 * 2 ** z;
const tileY = (lat: number, z: number) => { const rad = Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI / 180; return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * 2 ** z; };

/** The zoom whose pixels give about `columns` samples across the box, lowered until it needs at most 16 tiles. */
export function terrainZoom(box: TerrainBox, columns: number) {
  const width = Math.max(1e-6, box.east - box.west);
  let zoom = Math.max(1, Math.min(MAX_ZOOM, Math.ceil(Math.log2(columns * 360 / (256 * width)))));
  for (; zoom > 1; zoom--) {
    const across = Math.floor(tileX(box.east, zoom)) - Math.floor(tileX(box.west, zoom)) + 1, down = Math.floor(tileY(box.south, zoom)) - Math.floor(tileY(box.north, zoom)) + 1;
    if (across * down <= MAX_TILES) break;
  }
  return zoom;
}

export class TerrainTileCache {
  private inFlight = new Map<string, Promise<Float32Array | null>>();
  private failedUntil = new Map<string, number>();
  private bytes: number | null = null;
  constructor(private readonly options: { directory: string; fetchUrl: FetchUrl; maxBytes?: number }) {}

  private file(z: number, x: number, y: number) { return path.join(this.options.directory, String(z), String(x), `${y}.png`); }

  /** One tile's metres: from disk, else fetched and kept. null when it cannot be had now (asked again after ten minutes). */
  tile(z: number, x: number, y: number, signal?: AbortSignal): Promise<Float32Array | null> {
    const key = `${z}/${x}/${y}`;
    const running = this.inFlight.get(key);
    if (running) return running;
    const work = (async () => {
      const file = this.file(z, x, y);
      try { const bytes = await fs.promises.readFile(file); const now = new Date(); fs.utimes(file, now, now, () => undefined); return terrariumMetres(decodePng(bytes)); } catch { /* not kept yet, or damaged */ }
      if ((this.failedUntil.get(key) ?? 0) > Date.now()) return null;
      try {
        const answer = await this.options.fetchUrl(TERRAIN_TILE_URL(z, x, y), { headers: { 'User-Agent': TERRAIN_USER_AGENT, Accept: 'image/png' } }, { timeoutMs: 15_000, signal });
        if (!answer.ok) throw Error(`The terrain server answered ${answer.status}.`);
        const bytes = Buffer.from(await answer.arrayBuffer());
        if (bytes.length > 2 * 1024 * 1024) throw Error('The terrain tile is too large.');
        const metres = terrariumMetres(decodePng(bytes));
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        const incoming = `${file}.incoming-${process.pid}`;
        await fs.promises.writeFile(incoming, bytes);
        await fs.promises.rename(incoming, file);
        this.kept(bytes.length);
        return metres;
      } catch {
        if (!signal?.aborted) this.failedUntil.set(key, Date.now() + FAILURE_MS);
        if (this.failedUntil.size > 2000) this.failedUntil.clear();
        return null;
      }
    })().finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, work);
    return work;
  }

  /** The tiles over a box at one zoom, read bilinearly in their own pixels; NaN over a tile that could not be had. */
  private async sampler(box: TerrainBox, zoom: number, signal?: AbortSignal) {
    const x0 = Math.floor(tileX(box.west, zoom)), x1 = Math.floor(tileX(box.east, zoom)), y0 = Math.floor(tileY(box.north, zoom)), y1 = Math.floor(tileY(box.south, zoom));
    const limit = 2 ** zoom, wanted: Array<[number, number]> = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (y >= 0 && y < limit) wanted.push([x, y]);
    const tiles = new Map<string, Float32Array | null>();
    // Four at a time: a scene asks for at most 16.
    for (let at = 0; at < wanted.length; at += 4) {
      const batch = wanted.slice(at, at + 4);
      const answers = await Promise.all(batch.map(([x, y]) => this.tile(zoom, ((x % limit) + limit) % limit, y, signal)));
      batch.forEach(([x, y], index) => tiles.set(`${x}/${y}`, answers[index]));
    }
    const sample = (px: number, py: number) => {
      const tx = Math.floor(px / 256), ty = Math.floor(py / 256), tile = tiles.get(`${tx}/${ty}`);
      if (!tile) return NaN;
      const lx = Math.min(255, Math.max(0, Math.floor(px - tx * 256))), ly = Math.min(255, Math.max(0, Math.floor(py - ty * 256)));
      return tile[ly * 256 + lx];
    };
    const at = (lng: number, lat: number) => {
      const px = tileX(lng, zoom) * 256 - .5, py = tileY(lat, zoom) * 256 - .5, fx = Math.floor(px), fy = Math.floor(py), dx = px - fx, dy = py - fy;
      const a = sample(fx, fy), b = sample(fx + 1, fy), c = sample(fx, fy + 1), d = sample(fx + 1, fy + 1);
      return [a, b, c, d].some(Number.isNaN) ? [a, b, c, d].find(v => !Number.isNaN(v)) ?? NaN : (a * (1 - dx) + b * dx) * (1 - dy) + (c * (1 - dx) + d * dx) * dy;
    };
    return { at, tiles: tiles.size, missingTiles: [...tiles.values()].filter(tile => !tile).length };
  }

  /** Elevation over the box: `columns` samples west to east (at most 256), rows chosen so cells are about square on the
   * ground, north row first. Cells over a tile that could not be had are NaN. */
  async grid(box: TerrainBox, columns: number, signal?: AbortSignal): Promise<TerrainGrid> {
    columns = Math.max(8, Math.min(MAX_COLUMNS, Math.round(columns)));
    const middle = (box.south + box.north) / 2, width = Math.max(1e-6, box.east - box.west), height = Math.max(1e-6, box.north - box.south);
    const rows = Math.max(8, Math.min(MAX_COLUMNS, Math.round(columns * height / (width * Math.max(.2, Math.cos(middle * Math.PI / 180))))));
    const zoom = terrainZoom(box, columns), ground = await this.sampler(box, zoom, signal);
    const metres = new Float32Array(columns * rows);
    let min = Infinity, max = -Infinity;
    for (let row = 0; row < rows; row++) {
      const lat = box.north - (row + .5) / rows * height;
      for (let column = 0; column < columns; column++) metres[row * columns + column] = ground.at(box.west + (column + .5) / columns * width, lat);
    }
    // Only a box with cells that may be surveyed water asks for the sea floor (one to four more tiles, kept on disk).
    if (zoom > SEA_ZOOM && metres.some(value => Math.abs(value) <= SURVEYED_WATER_M)) {
      const sea = await this.sampler(box, SEA_ZOOM, signal);
      for (let row = 0; row < rows; row++) {
        const lat = box.north - (row + .5) / rows * height;
        for (let column = 0; column < columns; column++) {
          const at = row * columns + column;
          if (!(Math.abs(metres[at]) <= SURVEYED_WATER_M)) continue;
          const depth = sea.at(box.west + (column + .5) / columns * width, lat);
          if (depth <= SEA_FLOOR_M) metres[at] = depth;
        }
      }
    }
    for (const value of metres) { if (value < min) min = value; if (value > max) max = value; }
    return { ...box, columns, rows, zoom, tiles: ground.tiles, missingTiles: ground.missingTiles, min: Number.isFinite(min) ? min : 0, max: Number.isFinite(max) ? max : 0, metres };
  }

  /** Keeps the cache within its bound once it is known to be over it; the total is counted once per start. */
  private kept(added: number) {
    if (this.bytes === null) this.bytes = this.usage();
    else this.bytes += added;
    if (this.bytes <= (this.options.maxBytes ?? 300 * 1024 * 1024)) return;
    const files: Array<{ file: string; used: number; size: number }> = [];
    const walk = (dir: string) => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) walk(full); else if (entry.name.endsWith('.png')) { const stat = fs.statSync(full); files.push({ file: full, used: stat.mtimeMs, size: stat.size }); } } };
    try { walk(this.options.directory); } catch { return; }
    let total = files.reduce((sum, file) => sum + file.size, 0);
    const target = (this.options.maxBytes ?? 300 * 1024 * 1024) * .9;
    for (const file of files.sort((a, b) => a.used - b.used)) { if (total <= target) break; fs.rmSync(file.file, { force: true }); total -= file.size; }
    this.bytes = total;
  }

  usage() {
    let total = 0;
    const walk = (dir: string) => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) walk(full); else if (entry.name.endsWith('.png')) total += fs.statSync(full).size; } };
    try { walk(this.options.directory); } catch { return 0; }
    return total;
  }
}
