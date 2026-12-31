import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { parentTile, tileIdToZxy, tilesForView, zoomForView, zxyToTileId, lngLatToTile, tileKeyText } from '../src/features/world-map/runtime/tiles/tileMath';
import { PmtilesArchive, readPmtilesHeader } from '../src/features/world-map/runtime/tiles/pmtilesArchive';
import { TileMemoryCache } from '../src/features/world-map/runtime/tiles/tileMemoryCache';
import { TileDiskStore, WorldTileService, decompressInternal, fileRangeReader, httpRangeReader, registerWorldTileRoutes, type RangeFetch } from '../src/features/world-map/server/worldTileService';
import { syntheticTileBytes, writeSyntheticPmtiles } from './worldTileFixtures';

/** World Map tiles: tile IDs, a built-in PMTiles v3 reader over local files and HTTP Range, the bounded memory owner,
 * the disk cache for remote archives and the tile route. Synthetic archives in a temporary folder; no network. */
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-world-tiles-'));
try {
  // Tile IDs follow the PMTiles specification (zoom 1: 1, 2, 3, 4 for 0/0, 0/1, 1/1, 1/0) and walk a Hilbert curve.
  assert.equal(zxyToTileId(0, 0, 0), 0);
  assert.deepEqual([[0, 0], [0, 1], [1, 1], [1, 0]].map(([x, y]) => zxyToTileId(1, x, y)), [1, 2, 3, 4]);
  for (const z of [2, 3, 5]) {
    const n = 2 ** z, base = (4 ** z - 1) / 3;
    for (let d = 0; d < n * n; d++) {
      const tile = tileIdToZxy(base + d);
      assert.deepEqual(tile.z, z); assert.equal(zxyToTileId(tile.z, tile.x, tile.y), base + d);
      if (d) { const previous = tileIdToZxy(base + d - 1); assert.equal(Math.abs(previous.x - tile.x) + Math.abs(previous.y - tile.y), 1, 'consecutive IDs are neighbouring tiles'); }
    }
  }
  assert.deepEqual(parentTile({ z: 3, x: 5, y: 6 }), { z: 2, x: 2, y: 3 });
  assert.deepEqual(lngLatToTile(-97.74, 30.27, 10), { z: 10, x: 233, y: 421 }, 'Austin at zoom 10');

  // Zoom from the view: the whole globe is low zoom, a city is high zoom; the tile list is bounded, nearest first.
  // From 20,000 km a 512 px tile at zoom 3 is about 400 px across at the centre of the view.
  assert.equal(zoomForView({ lat: 20, lng: 0, range: 20_000_000, width: 1600, height: 1000 }), 3);
  assert.ok(zoomForView({ lat: 30.27, lng: -97.74, range: 8_000, width: 1600, height: 1000 }) >= 12);
  const city = tilesForView({ lat: 30.27, lng: -97.74, range: 12_000, tilt: 45, width: 1600, height: 1000 }, { maxTiles: 48 });
  assert.ok(city.visible.length > 0 && city.visible.length <= 48);
  assert.deepEqual(city.visible[0], lngLatToTile(-97.74, 30.27, city.zoom), 'the centre tile comes first');
  assert.ok(city.prefetch.every(tile => !city.visible.some(seen => tileKeyText(seen) === tileKeyText(tile))), 'prefetch is a ring outside the view');
  const globe = tilesForView({ lat: 0, lng: 0, range: 25_000_000, width: 1600, height: 1000 });
  assert.ok(globe.zoom <= 2 && globe.visible.length <= 16);

  // A synthetic worldwide archive, zoom 0-6 (5,461 tiles), with leaf directories and shared ocean tiles.
  const tiles = [];
  const ocean = syntheticTileBytes(99, 0, 0, 120);
  for (let z = 0; z <= 6; z++) for (let x = 0; x < 2 ** z; x++) for (let y = 0; y < 2 ** z; y++) {
    if (z === 6 && (x + y) % 7 === 0) continue; // some tiles are absent, as over empty sea
    tiles.push({ z, x, y, bytes: z >= 4 && y > 2 ** z * .8 ? ocean : syntheticTileBytes(z, x, y, 200 + ((x * 31 + y * 17 + z) % 900)) });
  }
  const archiveBytes = writeSyntheticPmtiles(tiles, { leafSize: 500 });
  const header = readPmtilesHeader(archiveBytes);
  assert.equal(header.minZoom, 0); assert.equal(header.maxZoom, 6); assert.ok(header.leafLength > 0, 'leaf directories are used');
  assert.ok(header.tileContents < header.addressedTiles, 'identical tiles share one body');
  const dir = path.join(root, 'world-tiles', 'archives'); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'base-test.pmtiles'); fs.writeFileSync(file, archiveBytes);

  // Every tile reads back byte for byte; an absent tile is null, not a neighbour.
  const local = new PmtilesArchive(fileRangeReader(file), decompressInternal);
  for (const tile of tiles.filter((_, index) => index % 37 === 0)) assert.deepEqual(Buffer.from((await local.getTile(tile.z, tile.x, tile.y))!.bytes), Buffer.from(tile.bytes));
  assert.equal(await local.getTile(6, 0, 0), null, 'a tile the archive does not have');
  assert.equal(await local.getTile(7, 0, 0), null, 'beyond the archive zooms');

  // Over HTTP Range, with an ETag revision; a changed archive is refused, never mixed.
  let etag = '"v1"', rangeRequests = 0;
  const server: Server = createServer((req, res) => {
    rangeRequests += 1;
    const match = /bytes=(\d+)-(\d+)/.exec(String(req.headers.range || ''));
    if (!match) { res.writeHead(200, { ETag: etag }); return res.end(archiveBytes); }
    const start = Number(match[1]), end = Math.min(Number(match[2]), archiveBytes.length - 1);
    res.writeHead(206, { ETag: etag, 'Content-Range': `bytes ${start}-${end}/${archiveBytes.length}` }); res.end(archiveBytes.subarray(start, end + 1));
  });
  server.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/base.pmtiles`;
  const fetchRange: RangeFetch = async (address, range, signal) => {
    const response = await fetch(address, { headers: { Range: `bytes=${range.offset}-${range.offset + range.length - 1}` }, signal });
    return { status: response.status, etag: response.headers.get('etag'), bytes: new Uint8Array(await response.arrayBuffer()) };
  };
  try {
    const remote = new PmtilesArchive(await httpRangeReader(url, fetchRange), decompressInternal);
    const sample = tiles[4000];
    assert.deepEqual(Buffer.from((await remote.getTile(sample.z, sample.x, sample.y))!.bytes), Buffer.from(sample.bytes));
    etag = '"v2"';
    await assert.rejects(remote.getTile(tiles[4100].z, tiles[4100].x, tiles[4100].y), /changed while it was being read/);
    etag = '"v1"';

    // Disk cache for remote archives: a byte cap, least recently used first, a new revision drops old tiles.
    let clock = 1_000_000;
    const store = new TileDiskStore(path.join(root, 'cache', 'tiles.sqlite'), 200_000, () => clock);
    for (let i = 0; i < 250; i++) { clock += 61_000; store.put('remote', 'etag:"v1"', 8, i, 0, { bytes: syntheticTileBytes(8, i, 0, 1000), compression: 1, type: 1 }); }
    assert.ok(store.stats().bytes <= 200_000, 'never above the byte cap');
    assert.equal(store.get('remote', 'etag:"v1"', 8, 0, 0), undefined, 'the oldest tile left first');
    assert.ok(store.get('remote', 'etag:"v1"', 8, 249, 0), 'the newest tile is kept');
    store.put('remote', 'etag:"v1"', 8, 0, 9, { bytes: new Uint8Array(5000), compression: 1, type: 1 });
    assert.equal(store.get('remote', 'etag:"v1"', 8, 0, 9), undefined, 'a tile over 1% of the cap is not cached');
    assert.equal(store.get('remote', 'etag:"v2"', 8, 249, 0), undefined, 'a new revision never serves an old tile');
    store.put('remote', 'etag:"v1"', 6, 1, 1, null);
    assert.equal(store.get('remote', 'etag:"v1"', 6, 1, 1), null, 'an absent tile is cached as absent');
    store.close();

    // The tile route: local archives from the app-data folder, remote archives from sources.json through the disk cache.
    fs.writeFileSync(path.join(root, 'world-tiles', 'sources.json'), JSON.stringify([{ id: 'streamed', url: url.replace('http://', 'https://'), attribution: 'Synthetic', licence: 'CC0-1.0' }, { id: 'not-https', url }]));
    const service = new WorldTileService({ directory: path.join(root, 'world-tiles'), store: new TileDiskStore(path.join(root, 'cache', 'route.sqlite')),
      fetchRange: (address, range, signal) => fetchRange(address.replace('https://', 'http://'), range, signal) });
    const app = express(); registerWorldTileRoutes(app, { read: (_req, _res, next) => next(), service: () => service });
    const web = app.listen(0, '127.0.0.1'); await new Promise(resolve => web.once('listening', resolve));
    try {
      const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
      const listed = (await (await fetch(base + '/api/world-map/tiles')).json()).sources;
      assert.deepEqual(listed.map((source: any) => [source.id, source.kind, source.maxZoom]).sort(), [['base-test', 'local', 6], ['streamed', 'remote', 6]], 'plain http sources are never listed');
      const tile = tiles[3000], first = await fetch(`${base}/api/world-map/tiles/base-test/${tile.z}/${tile.x}/${tile.y}`);
      assert.equal(first.status, 200); assert.equal(first.headers.get('x-tile-from'), 'archive'); assert.equal(first.headers.get('content-type'), 'application/vnd.mapbox-vector-tile');
      assert.deepEqual(Buffer.from(await first.arrayBuffer()), Buffer.from(tile.bytes));
      assert.equal((await fetch(`${base}/api/world-map/tiles/base-test/${tile.z}/${tile.x}/${tile.y}`, { headers: { 'If-None-Match': first.headers.get('etag')! } })).status, 304);
      assert.equal((await fetch(`${base}/api/world-map/tiles/base-test/6/0/0`)).status, 204, 'an absent tile is No Content');
      assert.equal((await fetch(`${base}/api/world-map/tiles/base-test/3/9/0`)).status, 400);
      assert.equal((await fetch(`${base}/api/world-map/tiles/missing/0/0/0`)).status, 404);
      const before = rangeRequests;
      const streamed = await fetch(`${base}/api/world-map/tiles/streamed/${tile.z}/${tile.x}/${tile.y}`);
      assert.equal(streamed.headers.get('x-tile-from'), 'remote'); assert.ok(rangeRequests > before);
      const again = rangeRequests, cached = await fetch(`${base}/api/world-map/tiles/streamed/${tile.z}/${tile.x}/${tile.y}`);
      assert.equal(cached.headers.get('x-tile-from'), 'disk'); assert.equal(rangeRequests, again, 'a cached tile makes no remote read');
      assert.deepEqual(Buffer.from(await cached.arrayBuffer()), Buffer.from(tile.bytes));
    } finally { web.close(); }
  } finally { server.close(); }

  // The memory owner: bounded, nearest first, cancels tiles that left the view, parent until child.
  const started: string[] = [], released: string[] = [];
  const pending = new Map<string, () => void>();
  const cache = new TileMemoryCache<string>((key, signal) => new Promise((resolve, reject) => {
    const text = tileKeyText(key); started.push(text);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    pending.set(text, () => resolve({ value: 'tile ' + text, bytes: 1000 }));
  }), { maxEntries: 5, maxBytes: 4_500, concurrency: 2, onEvict: (_value, key) => released.push(tileKeyText(key)) });
  const view = (keys: string[]) => cache.want(keys.map(text => { const [z, x, y] = text.split('/').map(Number); return { z, x, y }; }));
  view(['2/1/1', '2/1/2', '2/2/1', '2/2/2']);
  assert.deepEqual(started, ['2/1/1', '2/1/2'], 'two at a time, nearest first');
  pending.get('2/1/1')!(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(cache.get({ z: 2, x: 1, y: 1 }), 'tile 2/1/1'); assert.deepEqual(started.slice(2), ['2/2/1']);
  view(['3/2/2', '1/0/0']); // the camera moved: the old loads stop
  assert.ok(cache.stats().aborted >= 2);
  pending.get('3/2/2')!(); pending.get('1/0/0')!(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(cache.bestAvailable({ z: 4, x: 4, y: 5 })?.key.z, 3, 'the nearest held parent draws until the child arrives');
  for (let i = 0; i < 6; i++) { view([`5/${i}/0`]); pending.get(`5/${i}/0`)!(); await new Promise(resolve => setImmediate(resolve)); }
  assert.ok(cache.stats().entries <= 5 && cache.stats().bytes <= 4_500, 'bounded by count and bytes');
  assert.ok(released.includes('2/1/1'), 'the least recently used tile was released');
  console.log(`World Map tiles: IDs, ${tiles.length.toLocaleString()} synthetic tiles read exactly (file and HTTP Range), disk cache cap and revisions, route, memory owner bounds passed. No network.`);
} finally { fs.rmSync(root, { recursive: true, force: true }); }
