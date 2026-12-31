import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { decodePng, terrariumMetres, terrainZoom, TerrainTileCache, TERRAIN_TILE_URL } from '../src/features/world-map/server/datasets/terrainTiles';

/** Ground elevation for located Neural Map scenes (owner approval, 28 Nov 2026): the PNG decoder reads every filter a
 * terrain tile uses, colours become metres, a box becomes a grid, tiles are fetched once and kept, and a tile that cannot
 * be had leaves its cells missing (never zero). Made-up tiles; no network, no model. */

function png(width: number, height: number, pixel: (x: number, y: number) => [number, number, number], filterOf: (row: number) => number) {
  const stride = width * 3, raw = Buffer.alloc((stride + 1) * height), plain = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) plain.set(pixel(x, y), y * stride + x * 3);
  for (let y = 0; y < height; y++) {
    const filter = filterOf(y); raw[y * (stride + 1)] = filter;
    for (let i = 0; i < stride; i++) {
      const value = plain[y * stride + i], left = i >= 3 ? plain[y * stride + i - 3] : 0, up = y ? plain[(y - 1) * stride + i] : 0, corner = y && i >= 3 ? plain[(y - 1) * stride + i - 3] : 0;
      const p = left + up - corner, pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - corner);
      const predictor = filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >> 1 : filter === 4 ? (pa <= pb && pa <= pc ? left : pb <= pc ? up : corner) : 0;
      raw[y * (stride + 1) + 1 + i] = (value - predictor) & 255;
    }
  }
  const chunk = (type: string, body: Buffer) => { const length = Buffer.alloc(4); length.writeUInt32BE(body.length); return Buffer.concat([length, Buffer.from(type, 'latin1'), body, Buffer.alloc(4)]); };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// Terrarium: metres + 32768 = R * 256 + G + B / 256.
const encode = (metres: number): [number, number, number] => { const v = metres + 32768; return [Math.floor(v / 256), Math.floor(v) % 256, Math.round((v % 1) * 256)]; };

// Every filter type round-trips, with varied pixels.
const varied = png(9, 5, (x, y) => [(x * 37 + y * 11) % 256, (x * 5 + y * 71) % 256, (x * y * 13) % 256], row => row % 5);
const decoded = decodePng(varied);
assert.deepEqual([decoded.width, decoded.height, decoded.channels], [9, 5, 3]);
for (let y = 0; y < 5; y++) for (let x = 0; x < 9; x++) assert.deepEqual([...decoded.pixels.subarray((y * 9 + x) * 3, (y * 9 + x) * 3 + 3)], [(x * 37 + y * 11) % 256, (x * 5 + y * 71) % 256, (x * y * 13) % 256], `pixel ${x},${y}`);
assert.throws(() => decodePng(Buffer.from('not a png')), /Not a PNG/);
const metres = terrariumMetres(decodePng(png(2, 1, x => encode(x ? -50.5 : 1234), () => 0)));
assert.deepEqual([...metres], [1234, -50.5]);

// Zoom: about the asked columns across the box, and at most 16 tiles.
assert.equal(terrainZoom({ west: -96, south: 29, east: -95, north: 30 }, 160), 8);
const wide = terrainZoom({ west: -110, south: 25, east: -90, north: 40 }, 256);
assert.ok(wide <= 5, 'a wide box lowers the zoom to stay within 16 tiles');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-terrain-'));
try {
  const asked: string[] = [];
  let down = false;
  const tile = png(256, 256, (x, y) => encode(100 + x * .25 + y * .5), row => (row % 4) + 1);
  const fetchUrl = async (url: string) => { asked.push(url); return down ? new Response('', { status: 503 }) : new Response(tile, { headers: { 'Content-Type': 'image/png' } }); };
  const cache = new TerrainTileCache({ directory: root, fetchUrl: fetchUrl as any });
  const box = { west: -95.6, south: 29.6, east: -95.2, north: 29.9 };
  const grid = await cache.grid(box, 40);
  assert.equal(grid.columns, 40);
  assert.ok(grid.rows >= 30 && grid.rows <= 40, 'rows keep cells about square on the ground');
  assert.equal(grid.missingTiles, 0);
  assert.ok(grid.min >= 100 && grid.max <= 100 + 255 * .25 + 255 * .5 + 1, 'metres come from the tile colours');
  assert.ok([...grid.metres].every(value => Number.isFinite(value)));
  assert.ok(asked.every(url => url.startsWith('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/')));
  const first = asked.length;
  await cache.grid(box, 40);
  assert.equal(asked.length, first, 'kept tiles are not fetched again');
  assert.ok(cache.usage() > 0);
  // A tile that cannot be had: its cells are missing, not zero, and it is not asked for again at once.
  down = true;
  const elsewhere = await cache.grid({ west: 10.1, south: 45.1, east: 10.3, north: 45.2 }, 16);
  assert.ok(elsewhere.missingTiles > 0 && [...elsewhere.metres].every(Number.isNaN));
  const again = asked.length;
  await cache.grid({ west: 10.1, south: 45.1, east: 10.3, north: 45.2 }, 16);
  assert.equal(asked.length, again, 'a failed tile waits before it is asked for again');
  assert.equal(TERRAIN_TILE_URL(3, 1, 2), 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/3/1/2.png');
  // The sea beside a coast: a land survey stores it as 1 m, and the coarser tiles still have the sea floor.
  const coast = path.join(root, 'coast'), seen: number[] = [];
  const shore = (z: number) => png(256, 256, (x, y) => encode(z > 8 ? (x < 128 ? 1 : 40) : -60), () => 0);
  const sea = new TerrainTileCache({ directory: coast, fetchUrl: (async (url: string) => { const z = Number(url.split('/').at(-3)); seen.push(z); return new Response(shore(z), { headers: { 'Content-Type': 'image/png' } }); }) as any });
  const beside = await sea.grid({ west: -122.05, south: 36.34, east: -121.8, north: 36.58 }, 200);
  assert.ok(beside.zoom > 8 && seen.includes(8), 'the sea floor is asked for at one coarser zoom');
  assert.ok([...beside.metres].every(value => value === -60 || value > 1.5), 'water that the survey stored as 1 m is sea, and land keeps its height');
  assert.equal(beside.min, -60);
  const inland = new TerrainTileCache({ directory: path.join(root, 'inland'), fetchUrl: (async (url: string) => { seen.push(-Number(url.split('/').at(-3))); return new Response(png(256, 256, () => encode(300), () => 0), { headers: { 'Content-Type': 'image/png' } }); }) as any });
  await inland.grid({ west: -100.05, south: 36.34, east: -99.8, north: 36.58 }, 200);
  assert.ok(!seen.includes(-8), 'a box without such cells asks for no more tiles');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
console.log('Terrain tiles: PNG filters decoded, Terrarium metres, zoom within 16 tiles, grid sampled, tiles kept, missing tiles stay missing.');
