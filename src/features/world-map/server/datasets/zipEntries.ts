import { createInflateRaw, inflateRawSync } from 'node:zlib';

/** Zip reader for publisher dataset archives (Natural Earth, GeoNames, WRI, UCDP). Unlike the research upload reader
 * (`features/ask-ai/server/research/archiveReader.ts`, 24 MB in total), a dataset member may be a few hundred MB, so a
 * member can be streamed. Entries are read in memory only: no member name ever becomes a file path. Stored and
 * deflated members only; encrypted and zip64 archives are refused. Every member's CRC-32 is checked. */

export interface ZipEntryInfo { name: string; method: 0 | 8; compressedSize: number; size: number; crc: number; dataOffset: number }

const fail = (why: string) => new Error(`The archive is not readable: ${why}.`);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  return table;
})();
export function crc32Update(crc: number, data: Uint8Array) {
  let c = crc ^ 0xffffffff;
  for (let index = 0; index < data.length; index++) c = CRC_TABLE[(c ^ data[index]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function safeName(name: string) {
  if (!name || name.length > 512 || /[\u0000-\u001f\u007f\\]/.test(name) || name.startsWith('/') || /^[a-z]:/i.test(name) || name.split('/').some(part => part === '..')) throw fail('unsafe member name');
  return name;
}

export function listZipEntries(data: Buffer, limits: { entries?: number; entryBytes?: number } = {}): ZipEntryInfo[] {
  const maxEntries = limits.entries ?? 4_000, maxEntry = limits.entryBytes ?? 1_500 * 1024 * 1024;
  let end = -1;
  for (let at = data.length - 22; at >= Math.max(0, data.length - 65_557); at--) {
    if (data.readUInt32LE(at) === 0x06054b50 && at + 22 + data.readUInt16LE(at + 20) === data.length) { end = at; break; }
  }
  if (end < 0) throw fail('no end of central directory');
  if (data.readUInt16LE(end + 4) || data.readUInt16LE(end + 6)) throw fail('multi-disk archive');
  const count = data.readUInt16LE(end + 10), size = data.readUInt32LE(end + 12), start = data.readUInt32LE(end + 16);
  if (count === 0xffff || start === 0xffffffff) throw fail('zip64 archive');
  if (count > maxEntries || start + size > end) throw fail('central directory outside the archive');
  const entries: ZipEntryInfo[] = [];
  const names = new Set<string>();
  let offset = start;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > end || data.readUInt32LE(offset) !== 0x02014b50) throw fail('damaged central directory');
    const flags = data.readUInt16LE(offset + 8), method = data.readUInt16LE(offset + 10), crc = data.readUInt32LE(offset + 16);
    const compressedSize = data.readUInt32LE(offset + 20), uncompressed = data.readUInt32LE(offset + 24);
    const nameLength = data.readUInt16LE(offset + 28), extra = data.readUInt16LE(offset + 30), comment = data.readUInt16LE(offset + 32), local = data.readUInt32LE(offset + 42);
    if (flags & 1) throw fail('encrypted member');
    if (method !== 0 && method !== 8) throw fail(`compression method ${method}`);
    if (uncompressed > maxEntry) throw fail('member larger than the limit');
    const name = safeName(new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(offset + 46, offset + 46 + nameLength)));
    offset += 46 + nameLength + extra + comment;
    if (names.has(name)) throw fail('duplicate member name');
    names.add(name);
    if (local + 30 > start || data.readUInt32LE(local) !== 0x04034b50) throw fail('damaged local header');
    const dataOffset = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    if (dataOffset + compressedSize > start) throw fail('member data outside the archive');
    if (!name.endsWith('/')) entries.push({ name, method: method as 0 | 8, compressedSize, size: uncompressed, crc, dataOffset });
  }
  return entries;
}

export function findZipEntry(entries: ZipEntryInfo[], name: string | RegExp) {
  return entries.find(entry => typeof name === 'string' ? entry.name === name || entry.name.endsWith('/' + name) : name.test(entry.name)) || null;
}

/** A whole member in memory (bounded by its declared size). */
export function readZipEntry(data: Buffer, entry: ZipEntryInfo): Buffer {
  const raw = data.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
  const bytes = entry.method === 8 ? inflateRawSync(raw, { maxOutputLength: Math.max(1, entry.size) }) : Buffer.from(raw);
  if (bytes.length !== entry.size || crc32Update(0, bytes) !== entry.crc) throw fail(`member ${entry.name} does not match its checksum`);
  return bytes;
}

/** A member as a stream of chunks; the checksum is checked at the end (a mismatch throws before the last chunk). */
export async function* streamZipEntry(data: Buffer, entry: ZipEntryInfo): AsyncGenerator<Buffer> {
  const raw = data.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
  if (entry.method === 0) { if (crc32Update(0, raw) !== entry.crc) throw fail('checksum'); yield Buffer.from(raw); return; }
  const inflater = createInflateRaw({ chunkSize: 1 << 20 });
  inflater.end(raw);
  let crc = 0, size = 0, held: Buffer | null = null;
  try {
    for await (const chunk of inflater as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > entry.size) throw fail(`member ${entry.name} is larger than declared`);
      crc = crc32Update(crc, chunk);
      if (held) yield held;
      held = chunk;
    }
  } finally { inflater.destroy(); }
  if (size !== entry.size || crc !== entry.crc) throw fail(`member ${entry.name} does not match its checksum`);
  if (held) yield held;
}
