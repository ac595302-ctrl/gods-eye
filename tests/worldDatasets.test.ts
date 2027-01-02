import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { CsvRows, csvObjects, csvRows } from '../src/features/world-map/server/datasets/csvRows';
import { crc32Update, findZipEntry, listZipEntries, readZipEntry, streamZipEntry } from '../src/features/world-map/server/datasets/zipEntries';
import { readShapefile } from '../src/features/world-map/server/datasets/shapefile';
import { OutlineIndex, outlineContains, simplifyRing, type Outline } from '../src/features/world-map/server/datasets/naturalEarth';
import { WorldDatasetStore } from '../src/features/world-map/server/datasets/datasetStore';
import { queryPointLayer, type PointLayer } from '../src/features/world-map/server/datasets/pointLayers';
import { SliceSizer } from '../src/platform/memory/server/sliceSizer';
import { viewBox } from '../src/features/world-map/ui/worldDatasetLayers';

/** World Map dataset intake (27 Nov 2026): readers, original store, point queries and the slice sizer. Expected values
 * are written out here, not computed by the code under test. No network, no model. */

// CSV: quotes, escaped quotes, a quoted newline and CRLF, fed in chunks that split every construct.
{
  const text = 'id,name,note\r\n1,"Dallas, TX","said ""hi""\nthen left"\r\n2,Austin,\n3,,"x"\n';
  const whole = csvRows(text);
  assert.deepEqual(whole, [['id', 'name', 'note'], ['1', 'Dallas, TX', 'said "hi"\nthen left'], ['2', 'Austin', ''], ['3', '', 'x']]);
  for (let size = 1; size <= 7; size++) {
    const reader = new CsvRows(), rows: string[][] = [];
    for (let at = 0; at < text.length; at += size) rows.push(...reader.push(text.slice(at, at + size)));
    rows.push(...reader.end());
    assert.deepEqual(rows, whole, `chunks of ${size}`);
  }
  assert.deepEqual(csvObjects('﻿a,b\n1,2\n3\n').records, [{ a: '1', b: '2' }]);
  assert.equal(csvObjects('a,b\n1,2\n3\n').malformed, 1, 'a short row is counted, not padded');
  assert.throws(() => csvRows('a,"open'), /inside a quoted field/);
}

// Zip: a stored and a deflated member, read whole and streamed; a damaged member is refused.
function zipOf(members: Array<{ name: string; data: Buffer; deflate: boolean }>) {
  const locals: Buffer[] = [], centrals: Buffer[] = [];
  let offset = 0;
  for (const member of members) {
    const body = member.deflate ? deflateRawSync(member.data) : member.data, name = Buffer.from(member.name), crc = crc32Update(0, member.data);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(member.deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(member.data.length, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(member.deflate ? 8 : 0, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(member.data.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, name, body); centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const directory = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(members.length, 8); end.writeUInt16LE(members.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
{
  const big = Buffer.from('line\n'.repeat(400_000));
  const zip = zipOf([{ name: 'README.txt', data: Buffer.from('hello'), deflate: false }, { name: 'data/rows.csv', data: big, deflate: true }]);
  const entries = listZipEntries(zip);
  assert.deepEqual(entries.map(entry => [entry.name, entry.size]), [['README.txt', 5], ['data/rows.csv', 2_000_000]]);
  assert.equal(readZipEntry(zip, findZipEntry(entries, 'README.txt')!).toString(), 'hello');
  assert.equal(readZipEntry(zip, findZipEntry(entries, 'rows.csv')!).length, 2_000_000, 'a member found by its base name');
  let streamed = 0;
  for await (const chunk of streamZipEntry(zip, findZipEntry(entries, /\.csv$/)!)) streamed += chunk.length;
  assert.equal(streamed, 2_000_000);
  const damaged = Buffer.from(zip); damaged[30 + 'README.txt'.length] ^= 0xff;
  assert.throws(() => readZipEntry(damaged, listZipEntries(damaged)[0]), /checksum/);
  assert.throws(() => listZipEntries(zipOf([{ name: '../escape', data: Buffer.from('x'), deflate: false }])), /unsafe/);
}

// Shapefile: one polygon with a hole and one point, joined to their attribute rows by order.
{
  const ring = (points: number[][]) => points.flat();
  const outer = ring([[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]]), hole = ring([[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]);
  const polygon = Buffer.alloc(4 + 32 + 8 + 8 + (outer.length + hole.length) * 8);
  let at = 0; polygon.writeInt32LE(5, at); at += 4;
  for (const value of [0, 0, 10, 10]) { polygon.writeDoubleLE(value, at); at += 8; }
  polygon.writeInt32LE(2, at); polygon.writeInt32LE((outer.length + hole.length) / 2, at + 4); polygon.writeInt32LE(0, at + 8); polygon.writeInt32LE(outer.length / 2, at + 12); at += 16;
  for (const value of [...outer, ...hole]) { polygon.writeDoubleLE(value, at); at += 8; }
  const point = Buffer.alloc(20); point.writeInt32LE(1, 0); point.writeDoubleLE(-97.74, 4); point.writeDoubleLE(30.27, 12);
  const records = [polygon, point].map((content, index) => { const head = Buffer.alloc(8); head.writeInt32BE(index + 1, 0); head.writeInt32BE(content.length / 2, 4); return Buffer.concat([head, content]); });
  const header = Buffer.alloc(100); header.writeInt32BE(9994, 0); header.writeInt32BE((100 + records.reduce((sum, record) => sum + record.length, 0)) / 2, 24); header.writeInt32LE(1000, 28); header.writeInt32LE(5, 32);
  const shp = Buffer.concat([header, ...records]);
  const fields = [['name', 'C', 12], ['gn_id', 'N', 10]] as const;
  const dbfHeader = Buffer.alloc(32 + fields.length * 32 + 1); dbfHeader[0] = 3; dbfHeader.writeUInt32LE(2, 4); dbfHeader.writeUInt16LE(dbfHeader.length, 8); dbfHeader.writeUInt16LE(1 + 12 + 10, 10);
  fields.forEach(([name, type, width], index) => { dbfHeader.write(name, 32 + index * 32, 'latin1'); dbfHeader[32 + index * 32 + 11] = type.charCodeAt(0); dbfHeader[32 + index * 32 + 16] = width; });
  dbfHeader[dbfHeader.length - 1] = 0x0d;
  const row = (name: string, id: string) => Buffer.from(' ' + name.padEnd(12) + id.padStart(10), 'latin1');
  const features = readShapefile(shp, Buffer.concat([dbfHeader, row('Square', '4736286'), row('Austin', '')]));
  assert.deepEqual(features.map(feature => [feature.geometry.type, feature.properties.name, feature.properties.gn_id]), [['polygon', 'Square', 4736286], ['point', 'Austin', null]]);
  const square = features[0].geometry as { rings: Float64Array[]; bbox: [number, number, number, number] };
  assert.equal(square.rings.length, 2);
  const outline = { rings: square.rings, bbox: square.bbox };
  assert.equal(outlineContains(outline, 2, 2), true);
  assert.equal(outlineContains(outline, 5, 5), false, 'inside the hole is outside the outline');
  assert.equal(outlineContains(outline, 11, 5), false);
  assert.throws(() => readShapefile(shp, Buffer.concat([dbfHeader.subarray(0, 4), Buffer.from([1, 0, 0, 0]), dbfHeader.subarray(8), row('Square', '1')])), /2 shapes but 1 attribute rows/);
}

// Outlines: simplification keeps the ends and drops a near-straight point; the index never snaps to the nearest outline.
{
  const ring = new Float64Array([0, 0, 5, 0.001, 10, 0, 10, 10, 0, 10, 0, 0]);
  assert.deepEqual(Array.from(simplifyRing(ring, 0.01)), [0, 0, 10, 0, 10, 10, 0, 10, 0, 0]);
  const outline = (id: string, west: number): Outline => ({ id, level: 'region', name: id, countryIso3: 'USA', iso3166_2: null, geonamesId: id, wikidata: null, type: null, label: null, areaKm2: null,
    bbox: [west, 0, west + 2, 2], rings: [new Float64Array([west, 0, west + 2, 0, west + 2, 2, west, 2, west, 0])] });
  const index = new OutlineIndex([outline('A', 0), outline('B', 3)]);
  assert.equal(index.locate(1, 1)?.id, 'A');
  assert.equal(index.locate(4.5, 1.5)?.id, 'B');
  assert.equal(index.locate(2.5, 1), null, 'between two outlines is in neither');
}

// Point queries: the box, the antimeridian, watches, kinds, years and the largest first.
{
  const layer: PointLayer = { id: 'conflict-events', datasetId: 'ucdp-ged', revision: 'r', count: 4, unplaced: 0, lng: new Float32Array([10, 20, 179.5, -179.5]), lat: new Float32Array([0, 0, 0, 0]),
    kind: new Uint8Array([0, 1, 0, 0]), kinds: ['a', 'b'], size: new Float32Array([5, 50, NaN, 2]), sizeUnit: 'deaths', year: new Int16Array([2025, 2025, 2024, 2023]),
    ids: ['p0', 'p1', 'p2', 'p3'], labels: [], country: [], region: [], detail: {} };
  const areas = [{west: 9, east: 11, south: -1, north: 1}, {west: 179, east: -179, south: -1, north: 1}];
  const globe = {west:-180, east:180, south:-90, north:90};
  assert.deepEqual(queryPointLayer(layer, globe, {limit: 1, areas}), {inBox:3, undated:0, rows:[0]}, 'exclude off-watch rows before applying the limit');
  assert.deepEqual(queryPointLayer(layer, globe, {limit: 3, areas: [...areas, areas[0]]}).rows, [0,3,2], 'overlapping watches count once');
  assert.deepEqual(queryPointLayer(layer, {...globe, west:0, east:30}, {limit: 3, areas}).rows, [0], 'intersect watch with viewport');
  assert.deepEqual(queryPointLayer(layer, { west: 0, south: -1, east: 30, north: 1 }, { limit: 10 }).rows, [1, 0]);
  assert.deepEqual(queryPointLayer(layer, { west: 179, south: -1, east: -179, north: 1 }, { limit: 10 }).rows, [3, 2], 'a box across the antimeridian; a missing size sorts last');
  assert.deepEqual(queryPointLayer(layer, { west: -180, south: -90, east: 180, north: 90 }, { limit: 10, kinds: new Set(['a']), yearFrom: 2024 }).rows, [0, 2]);
  assert.deepEqual(queryPointLayer(layer, { west: -180, south: -90, east: 180, north: 90 }, { limit: 1 }), { inBox: 4, undated: 0, rows: [1] });
}

// View boxes: the whole world from far away; a regional box snapped to a grid; a box across the antimeridian.
{
  assert.equal(viewBox({ lat: 30, lng: -97 }, 20_000_000).bbox, '-180,-90,180,90');
  assert.equal(viewBox({ lat: 30.2, lng: -97.7 }, 400_000).bbox, viewBox({ lat: 30.21, lng: -97.69 }, 400_000).bbox, 'small pans reuse the same box');
  const [west, , east] = viewBox({ lat: 0, lng: 179.9 }, 600_000).bbox.split(',').map(Number);
  assert.ok(west > 0 && east < 0, 'west is east of east across the antimeridian');
}

// Slice sizer: halves after a slow slice, grows after a fast one, within its bounds.
{
  const sizer = new SliceSizer({ start: 8, min: 2, max: 20, targetMs: 40 });
  assert.equal(sizer.record(200), 4); assert.equal(sizer.record(200), 2); assert.equal(sizer.record(200), 2);
  assert.equal(sizer.record(5), 3); assert.equal(sizer.record(5), 5); assert.equal(sizer.record(40), 5);
  for (let i = 0; i < 10; i++) sizer.record(1);
  assert.equal(sizer.current, 20);
}

// Original store: a revision appears only when complete; caps, the disk floor, intake off, rechecks and pruning.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-world-datasets-'));
  let now = new Date('2026-11-27T12:00:00Z'), files: Record<string, { body: string; modified: string }> = {
    'https://example.test/a.txt': { body: 'alpha', modified: 'Fri, 27 Nov 2026 02:00:00 GMT' }, 'https://example.test/b.txt': { body: 'bravo!', modified: 'Thu, 26 Nov 2026 02:00:00 GMT' } };
  const calls: string[] = [];
  const fetchUrl = async (url: string, init: RequestInit) => {
    calls.push(`${init.method || 'GET'} ${url}`);
    const file = files[url];
    if (!file) return new Response('no', { status: 404 });
    const headers = { 'content-length': String(Buffer.byteLength(file.body)), 'last-modified': file.modified };
    return new Response(init.method === 'HEAD' ? null : file.body, { status: 200, headers });
  };
  const spec = { id: 'geonames', title: 'Test', publisher: 'Test', publisherUrl: '', licence: 'CC-BY-4.0', licenceUrl: '', licenceSeen: { how: 'seen', on: '2026-11-27' }, attribution: 'Test',
    files: [{ name: 'a.txt', url: 'https://example.test/a.txt', maxBytes: 100 }, { name: 'b.txt', url: 'https://example.test/b.txt', maxBytes: 100 }], recheckDays: 7, gives: '' } as any;
  let free = 10 * 1024 ** 3;
  const store = new WorldDatasetStore({ directory: root, fetchUrl: fetchUrl as any, freeBytes: () => free, now: () => now });
  const first = await store.ensure(spec);
  assert.equal(first.state, 'fetched');
  assert.equal(first.manifest!.revision.slice(0, 10), '2026-11-27', 'the revision starts with the newest publication date');
  assert.deepEqual(first.manifest!.files.map(file => [file.name, file.bytes]), [['a.txt', 5], ['b.txt', 6]]);
  assert.equal(fs.readFileSync(store.filePath('geonames', 'b.txt')!, 'utf8'), 'bravo!');
  calls.length = 0;
  assert.equal((await store.ensure(spec)).state, 'present');
  assert.deepEqual(calls, [], 'inside the recheck interval the publisher is not asked');
  now = new Date('2026-12-05T12:00:00Z');
  assert.equal((await store.ensure(spec)).state, 'unchanged');
  assert.deepEqual(calls, ['HEAD https://example.test/a.txt', 'HEAD https://example.test/b.txt'], 'an unchanged answer downloads nothing');
  now = new Date('2026-12-13T12:00:00Z'); files['https://example.test/a.txt'] = { body: 'alpha 2', modified: 'Sat, 12 Dec 2026 02:00:00 GMT' };
  const second = await store.ensure(spec);
  assert.equal(second.state, 'fetched');
  assert.notEqual(second.manifest!.revision, first.manifest!.revision);
  assert.equal(store.current('geonames')!.manifest.revision, second.manifest!.revision, 'the newest complete revision is current');
  // A file over its cap leaves no revision and no temporary folder behind.
  now = new Date('2026-12-21T12:00:00Z'); files['https://example.test/b.txt'] = { body: 'x'.repeat(200), modified: 'Mon, 21 Dec 2026 02:00:00 GMT' };
  const capped = await store.ensure(spec);
  assert.equal(capped.state, 'failed');
  assert.match((capped as any).reason, /over its cap/);
  assert.equal(store.current('geonames')!.manifest.revision, second.manifest!.revision);
  assert.deepEqual(fs.readdirSync(path.join(root, 'geonames')).filter(name => name.startsWith('.incoming')), []);
  // Low disk defers; intake off stops new fetches; two revisions are kept.
  free = 4 * 1024 ** 3; now = new Date('2026-12-29T12:00:00Z'); files['https://example.test/b.txt'] = { body: 'bravo 3', modified: 'Tue, 29 Dec 2026 02:00:00 GMT' };
  assert.equal((await store.ensure(spec)).state, 'deferred_disk');
  free = 10 * 1024 ** 3; store.setIntake('off');
  assert.equal((await store.ensure(spec)).state, 'off');
  store.setIntake('on');
  assert.equal((await store.ensure(spec)).state, 'fetched');
  assert.equal(fs.readdirSync(path.join(root, 'geonames')).filter(name => /^\d{4}-/.test(name)).length, 2);
  fs.rmSync(root, { recursive: true, force: true });
}

// A compressed transfer declares the compressed length; the decompressed body is complete, not short (OurAirports).
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-world-datasets-gzip-'));
  const body = 'id,name\n' + '1,Austin\n'.repeat(1000);
  const fetchUrl = async () => new Response(body, { status: 200, headers: { 'content-length': '120', 'content-encoding': 'gzip', 'last-modified': 'Fri, 27 Nov 2026 02:53:50 GMT' } });
  const spec = { id: 'ourairports', title: 'Test', publisher: 'Test', publisherUrl: '', licence: 'public-domain', licenceUrl: '', licenceSeen: { how: 'check', on: '2026-11-27' }, attribution: 'Test',
    files: [{ name: 'airports.csv', url: 'https://example.test/airports.csv', maxBytes: 100_000 }], recheckDays: 30, gives: '' } as any;
  const store = new WorldDatasetStore({ directory: root, fetchUrl: fetchUrl as any, freeBytes: () => 10 * 1024 ** 3 });
  const result = await store.ensure(spec);
  assert.equal(result.state, 'fetched', (result as any).reason);
  assert.equal(result.manifest!.files[0].bytes, Buffer.byteLength(body));
  fs.rmSync(root, { recursive: true, force: true });
}

console.log('World datasets: CSV in chunks, zip members, shapefiles, outlines, point queries, view boxes, slice sizes and the original store behave as specified. No network.');
