import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { savePointLayer } from '../src/features/world-map/server/datasets/pointLayerDiskCache';
import { townsLayer } from '../src/features/world-map/server/datasets/pointLayers';
import { drawnOutline, OutlineIndex, type Outline, type OutlineLevel } from '../src/features/world-map/server/datasets/naturalEarth';
import { writeOutlineFiles } from '../src/features/world-map/server/datasets/outlineFiles';
import { WorldLayerCache } from '../src/features/world-map/server/datasets/worldDatasetIntake';
import { registerWorldDatasetRoutes } from '../src/features/world-map/server/datasets/worldDatasetRoutes';
import { collectGarbage } from '../src/server/power/idleMemory';

/** One visit to World Map must not stay in the server (owner, 22 Dec 2026: 89 to 177 MB, for eight hours). Made-up
 * layers of the real size: 230,000 towns, and outlines of 1.4 million points. The live data (heap and buffers) is
 * measured before, after the reads an opening makes, and after the release. No network. */
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-layer-memory-'));
const live = () => { collectGarbage(); const usage = process.memoryUsage(); return (usage.heapUsed + usage.external) / 2 ** 20; };
const TOWNS = 230_000, revision = '2026-12-01-abcdef012345', outlineRevision = '2026-12-02-abcdef012345';
const towns = path.join(root, 'geonames'), outlines = path.join(root, 'naturalearth');
let seed = 7; const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;

/** A wavy circle of `points` points around a centre. */
function ring(lng: number, lat: number, radius: number, points: number) {
  const out = new Float64Array(points * 2);
  for (let at = 0; at < points; at++) { const angle = at / (points - 1) * Math.PI * 2, r = radius * (1 + .05 * Math.sin(angle * 37) + .01 * Math.sin(angle * 911)); out[at * 2] = lng + r * Math.cos(angle); out[at * 2 + 1] = lat + r * Math.sin(angle); }
  out[out.length - 2] = out[0]; out[out.length - 1] = out[1];
  return out;
}
function outline(level: OutlineLevel, index: number, lng: number, lat: number, radius: number, points: number): Outline {
  const rings = [ring(lng, lat, radius, points)], xs = rings[0].filter((_, at) => at % 2 === 0), ys = rings[0].filter((_, at) => at % 2 === 1);
  return { id: `${level}-${index}`, level, name: `${level === 'country' ? 'Country' : 'Région'} ${index}`, countryIso3: 'USA', iso3166_2: level === 'region' ? `US-${index}` : null, geonamesId: level === 'region' ? String(9000 + index) : null,
    wikidata: null, type: null, label: [lng, lat], areaKm2: null, bbox: [xs.reduce((a, b) => Math.min(a, b)), ys.reduce((a, b) => Math.min(a, b)), xs.reduce((a, b) => Math.max(a, b)), ys.reduce((a, b) => Math.max(a, b))], rings };
}

try {
  fs.mkdirSync(towns); fs.mkdirSync(outlines);
  // Written inside functions of their own, so that nothing of the made-up data is still held when the measuring starts.
  await (async () => {
    const cities = Array.from({ length: TOWNS }, (_, at) => ({ geonameId: String(1_000_000 + at), name: `Ville nº ${at}`, iso2: 'FR', admin1: String(at % 90), featureCode: at % 9 ? 'PPL' : 'PPLA', lat: random() * 160 - 80, lng: random() * 358 - 179, population: Math.floor(random() * 1e6) }));
    savePointLayer(path.join(towns, '.point-layer-towns.v2.bin'), townsLayer(cities, revision));
  })();
  const checks = await (async () => {
    const country = Array.from({ length: 200 }, (_, at) => outline('country', at, -170 + (at % 20) * 17, -70 + Math.floor(at / 20) * 14, 6, 3_000));
    const region = Array.from({ length: 4_000 }, (_, at) => outline('region', at, -170 + (at % 80) * 4.25, -70 + Math.floor(at / 80) * 2.8, 1.3, 200));
    await writeOutlineFiles(outlines, outlineRevision, { country, region }, async () => {});
    const index = new OutlineIndex(region), places = Array.from({ length: 60 }, () => ({ lng: random() * 340 - 170, lat: random() * 140 - 70 })).map(at => ({ ...at, id: index.locate(at.lng, at.lat)?.id ?? null }));
    return { places, rings: drawnOutline(country[7]).rings.globe, name: region[3].name };
  })();
  const files = { settings: () => ({ intake: 'on' }), current: (id: string) => id === 'geonames' ? { directory: towns, manifest: { revision } } : id === 'naturalearth-admin' ? { directory: outlines, manifest: { revision: outlineRevision } } : null } as any;
  const layers = new WorldLayerCache(files, async () => {});
  const app = express();
  registerWorldDatasetRoutes(app, { read: (_q, _s, next) => next(), mutate: (_q, _s, next) => next(), intake: () => ({ memoryState: () => null, status: () => ({}) }) as any, files: () => files, layers: () => layers });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const address = `http://127.0.0.1:${(server.address() as any).port}`;
  const ask = async (url: string) => { const response = await fetch(address + url); assert.equal(response.status, 200, url); return response.json() as Promise<any>; };
  try {
    // The first request loads code of its own; it does not count.
    await ask('/api/world-map/datasets'); const before = live();
    const started = performance.now();
    const shown = await (async () => {
      const points = await ask('/api/world-map/layers/points/towns?bbox=-180,-90,180,90&limit=2000');
      assert.equal(points.total, TOWNS); assert.equal(points.inBox, TOWNS); assert.equal(points.rows.length, 2_000);
      assert.ok(points.rows.every((row: any, at: number) => !at || points.rows[at - 1].size >= row.size), 'the largest come first');
      assert.match(points.rows[0].id, /^geonames:\d+$/); assert.equal(points.rows[0].label, `Ville nº ${Number(points.rows[0].id.slice(9)) - 1_000_000}`, 'each row has its own text');
      assert.equal(points.rows[0].region, `FR-${(Number(points.rows[0].id.slice(9)) - 1_000_000) % 90}`);
      const countries = await ask('/api/world-map/layers/outlines?level=country&detail=globe&bbox=-180,-90,180,90');
      assert.equal(countries.features.length, 200); assert.equal(countries.truncated, false); assert.equal(countries.features[7].name, 'Country 7'); assert.deepEqual(countries.features[7].rings, checks.rings);
      assert.equal(countries.vertices, countries.features.reduce((sum: number, item: any) => sum + item.rings.reduce((count: number, part: number[]) => count + part.length / 2, 0), 0));
      const near = await ask('/api/world-map/layers/outlines?level=region&detail=country&bbox=170,-80,-160,80');
      assert.ok(near.features.length > 10 && near.features.every((item: any) => item.label[0] <= -158 || item.label[0] >= 168), 'a view across 180 degrees');
      assert.equal((await ask('/api/world-map/layers/outlines?level=region&detail=globe&bbox=-180,-90,180,90')).truncated, true, 'a view with more than 600 says so');
      for (const place of checks.places) { const found = await layers.locate(place.lng, place.lat); assert.equal(found!.region?.id ?? null, place.id, 'the same region as with the outlines in memory'); }
      return points.rows.length;
    })();
    const readMs = performance.now() - started, after = live(), held = layers.stats();
    layers.release();
    const released = live();
    console.log(`Live data (heap + buffers): ${before.toFixed(1)} MB before, ${after.toFixed(1)} MB after ${shown} towns, borders and 60 places (${Math.round(readMs)} ms in all), ${released.toFixed(1)} MB after the release. Held between requests: ${JSON.stringify(held)}.`);
    assert.ok(after - before < 10, `the reads of one opening leave ${(after - before).toFixed(1)} MB`);
    assert.ok(released - before < 3, `${(released - before).toFixed(1)} MB stay after the release`);
    assert.equal(layers.stats().entries, 0);
    const slow: number[] = [];
    for (let at = 0; at < 5; at++) { const from = performance.now(); await ask('/api/world-map/layers/points/towns?bbox=-180,-90,180,90&limit=2000'); slow.push(performance.now() - from); }
    console.log(`Towns again: ${slow.map(ms => ms.toFixed(0)).join(', ')} ms.`);

    // A damaged copy is written again from the publisher's files; without them the answer is an error, not wrong borders.
    fs.writeFileSync(path.join(outlines, '.outlines-country-globe.v1.bin'), 'cut short');
    assert.equal((await fetch(`${address}/api/world-map/layers/outlines?level=country`)).status, 500);
  } finally { await new Promise(resolve => server.close(resolve)); }
} finally { fs.rmSync(root, { recursive: true, force: true }); }
