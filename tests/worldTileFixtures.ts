import { gzipSync } from 'node:zlib';
import { zxyToTileId } from '../src/features/world-map/runtime/tiles/tileMath';

/** Writes a synthetic PMTiles v3 archive for tests and measurements (no real map data). Identical tile bodies share
 * one offset; consecutive identical tiles share one run. Entries beyond `leafSize` go into leaf directories. */
export function writeSyntheticPmtiles(tiles: Array<{ z: number; x: number; y: number; bytes: Uint8Array }>, options: { leafSize?: number; tileCompression?: number; tileType?: number; metadata?: Record<string, unknown> } = {}) {
  const sorted = tiles.map(tile => ({ id: zxyToTileId(tile.z, tile.x, tile.y), bytes: tile.bytes, z: tile.z })).sort((a, b) => a.id - b.id);
  const bodies = new Map<string, { offset: number; length: number }>(), data: Uint8Array[] = [];
  let dataLength = 0;
  type Entry = { tileId: number; offset: number; length: number; runLength: number };
  const entries: Entry[] = [];
  for (const tile of sorted) {
    const key = Buffer.from(tile.bytes).toString('base64');
    let at = bodies.get(key);
    if (!at) { at = { offset: dataLength, length: tile.bytes.length }; bodies.set(key, at); data.push(tile.bytes); dataLength += tile.bytes.length; }
    const last = entries.at(-1);
    if (last && last.offset === at.offset && last.tileId + last.runLength === tile.id) last.runLength += 1;
    else entries.push({ tileId: tile.id, offset: at.offset, length: at.length, runLength: 1 });
  }
  const varint = (out: number[], value: number) => { while (value >= 128) { out.push((value % 128) | 0x80); value = Math.floor(value / 128); } out.push(value); };
  const directory = (list: Entry[]) => {
    const out: number[] = []; varint(out, list.length);
    let last = 0; for (const entry of list) { varint(out, entry.tileId - last); last = entry.tileId; }
    for (const entry of list) varint(out, entry.runLength);
    for (const entry of list) varint(out, entry.length);
    list.forEach((entry, index) => varint(out, index > 0 && entry.offset === list[index - 1].offset + list[index - 1].length ? 0 : entry.offset + 1));
    return new Uint8Array(gzipSync(Uint8Array.from(out)));
  };
  const leafSize = options.leafSize ?? 4096;
  let root: Uint8Array, leaves = new Uint8Array(0);
  if (entries.length <= leafSize) root = directory(entries);
  else {
    const parts: Uint8Array[] = [], pointers: Entry[] = [];
    let offset = 0;
    for (let index = 0; index < entries.length; index += leafSize) {
      const leaf = directory(entries.slice(index, index + leafSize));
      pointers.push({ tileId: entries[index].tileId, offset, length: leaf.length, runLength: 0 });
      parts.push(leaf); offset += leaf.length;
    }
    leaves = Buffer.concat(parts); root = directory(pointers);
  }
  const metadata = new Uint8Array(gzipSync(Buffer.from(JSON.stringify(options.metadata || { name: 'synthetic test archive', attribution: 'Synthetic tiles for tests' }))));
  const header = Buffer.alloc(127);
  header.write('PMTiles', 0, 'ascii'); header[7] = 3;
  const rootOffset = 127, metadataOffset = rootOffset + root.length, leafOffset = metadataOffset + metadata.length, dataOffset = leafOffset + leaves.length;
  const u64 = (at: number, value: number) => header.writeBigUInt64LE(BigInt(value), at);
  u64(8, rootOffset); u64(16, root.length); u64(24, metadataOffset); u64(32, metadata.length); u64(40, leafOffset); u64(48, leaves.length); u64(56, dataOffset); u64(64, dataLength);
  u64(72, sorted.length); u64(80, entries.length); u64(88, bodies.size);
  header[96] = 1; header[97] = 2; header[98] = options.tileCompression ?? 1; header[99] = options.tileType ?? 1;
  header[100] = sorted.length ? Math.min(...sorted.map(tile => tile.z)) : 0; header[101] = sorted.length ? Math.max(...sorted.map(tile => tile.z)) : 0;
  header.writeInt32LE(-180e7, 102); header.writeInt32LE(-85e7, 106); header.writeInt32LE(180e7, 110); header.writeInt32LE(85e7, 114);
  return Buffer.concat([header, root, metadata, leaves, ...data]);
}

/** Deterministic pseudo-random bytes, so tiles have realistic, non-repeating sizes. */
export function syntheticTileBytes(z: number, x: number, y: number, size: number) {
  const bytes = new Uint8Array(size);
  let seed = (z * 73856093) ^ (x * 19349663) ^ (y * 83492791);
  for (let i = 0; i < size; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; bytes[i] = seed & 0xff; }
  return bytes;
}
