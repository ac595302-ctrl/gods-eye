import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { loadPointLayer, savePointLayer } from '../src/features/world-map/server/datasets/pointLayerDiskCache';
import type { PointLayer } from '../src/features/world-map/server/datasets/pointLayers';
import { WorldLayerCache } from '../src/features/world-map/server/datasets/worldDatasetIntake';

/** The kept copy of a parsed point layer: it reads back exactly, only for its own revision, and a damaged file is
 * ignored (the layer is parsed again). Format 2 shares one string per distinct value; a format 1 copy (text as one gzip
 * JSON) still reads, so it can be rewritten once instead of parsing the publisher's file. Made-up rows. No network. */
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-point-cache-'));
try {
  const layer: PointLayer = { id: 'conflict-events', datasetId: 'ucdp-ged', revision: '2026-06-08-cb743c159c89', count: 3, unplaced: 1,
    lng: new Float32Array([-95.5, 30.25, 140.125]), lat: new Float32Array([29.75, -1.5, 35.5]), kind: new Uint8Array([0, 1, 1]), kinds: ['state-based', 'non-state'],
    size: new Float32Array([12, Number.NaN, 0]), sizeUnit: 'deaths', year: new Int16Array([2024, 2025, 1989]), ids: ['a1', 'b2', 'c3'], labels: ['Event A', 'Événement B', 'Event C'],
    country: ['US', 'CD', ''], region: ['US-TX', null, null] as any, detail: { where: ['Houston', 'Goma', ''], date: ['2024-01-02', '2025-03-04', '1989-05-06'] } };
  const file = path.join(root, '.point-layer-conflict-events.v2.bin');
  savePointLayer(file, layer);
  const back = (await loadPointLayer(file, layer.revision))!;
  assert.deepEqual([...back.lng], [...layer.lng]);
  assert.deepEqual([...back.lat], [...layer.lat]);
  assert.deepEqual([...back.kind], [...layer.kind]);
  assert.ok(Number.isNaN(back.size[1]) && back.size[0] === 12, 'a missing value stays missing');
  assert.deepEqual([...back.year], [...layer.year]);
  assert.deepEqual([back.ids, back.labels, back.country, back.region, back.detail, back.kinds, back.sizeUnit, back.count, back.unplaced],
    [layer.ids, layer.labels, layer.country, layer.region, layer.detail, layer.kinds, layer.sizeUnit, layer.count, layer.unplaced]);
  assert.equal(back.country[0], 'US');
  assert.ok(back.labels.every((label, index) => label === layer.labels[index]), 'accented text reads back exactly');
  // Repeated values are one string; an empty column (population hexagons have no IDs) stays empty.
  const repeated: PointLayer = { ...layer, id: 'population', count: 3, ids: [], labels: [], country: ['CD', 'CD', 'CD'], region: [null, null, null] as any, detail: {} };
  const repeatedFile = path.join(root, '.point-layer-population.v2.bin');
  savePointLayer(repeatedFile, repeated);
  const repeatedBack = (await loadPointLayer(repeatedFile, layer.revision))!;
  assert.deepEqual([repeatedBack.ids, repeatedBack.labels, repeatedBack.country, repeatedBack.region, repeatedBack.detail], [[], [], ['CD', 'CD', 'CD'], [null, null, null], {}]);
  // A format 1 copy: header with textOffset, the same numeric columns, then the text as gzip JSON.
  const older = path.join(root, '.point-layer-conflict-events.v1.bin');
  {
    const parts: Buffer[] = [], columns: Record<string, { offset: number; length: number; type: string }> = {};
    let offset = 0;
    for (const [name, array] of [['lng', layer.lng], ['lat', layer.lat], ['kind', layer.kind], ['size', layer.size], ['year', layer.year]] as const) {
      const piece = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
      columns[name] = { offset, length: array.length, type: array.constructor.name };
      parts.push(piece); offset += piece.length;
      const pad = (8 - (offset % 8)) % 8; if (pad) { parts.push(Buffer.alloc(pad)); offset += pad; }
    }
    const head = Buffer.from(JSON.stringify({ version: 1, id: layer.id, datasetId: layer.datasetId, revision: layer.revision, count: layer.count, unplaced: layer.unplaced, kinds: layer.kinds,
      sizeUnit: layer.sizeUnit, columns, textOffset: offset }));
    const length = Buffer.alloc(4); length.writeUInt32LE(head.length, 0);
    fs.writeFileSync(older, Buffer.concat([length, head, ...parts, zlib.gzipSync(JSON.stringify({ ids: layer.ids, labels: layer.labels, country: layer.country, region: layer.region, detail: layer.detail }))]));
  }
  const fromOlder = (await loadPointLayer(older, layer.revision))!;
  assert.deepEqual([fromOlder.ids, fromOlder.labels, fromOlder.region, fromOlder.detail, [...fromOlder.lat]], [layer.ids, layer.labels, layer.region, layer.detail, [...layer.lat]], 'a format 1 copy still reads');
  // The layer cache reads a format 1 copy instead of parsing the publisher's file (there is none here), rewrites it in
  // format 2 and removes it.
  const revisionDir = path.join(root, 'upgrade');
  fs.mkdirSync(revisionDir);
  fs.copyFileSync(older, path.join(revisionDir, '.point-layer-conflict-events.v1.bin'));
  const files = { current: (id: string) => id === 'ucdp-ged' ? { directory: revisionDir, manifest: { revision: layer.revision } } : null } as any;
  const upgraded = await new WorldLayerCache(files, async () => {}).pointLayer('conflict-events');
  assert.deepEqual(upgraded?.labels, layer.labels);
  assert.deepEqual(fs.readdirSync(revisionDir), ['.point-layer-conflict-events.v2.bin'], 'the format 1 copy is rewritten in format 2 and removed');
  assert.deepEqual((await loadPointLayer(path.join(revisionDir, '.point-layer-conflict-events.v2.bin'), layer.revision))?.detail, layer.detail);
  // A format 1 copy left beside a format 2 one is removed when the layer is read.
  fs.copyFileSync(older, path.join(revisionDir, '.point-layer-conflict-events.v1.bin'));
  await new WorldLayerCache(files, async () => {}).pointLayer('conflict-events');
  assert.deepEqual(fs.readdirSync(revisionDir), ['.point-layer-conflict-events.v2.bin']);
  assert.equal(await loadPointLayer(file, '2026-12-01-000000000000'), null, 'another revision is not used');
  fs.writeFileSync(file, fs.readFileSync(file).subarray(0, 40));
  assert.equal(await loadPointLayer(file, layer.revision), null, 'a damaged copy is ignored');
  assert.equal(await loadPointLayer(path.join(root, 'missing.bin'), layer.revision), null);
  console.log('Point layer disk cache: exact round trip (repeats shared, empty columns kept), format 1 still read, own revision only, damaged or missing copies ignored.');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
