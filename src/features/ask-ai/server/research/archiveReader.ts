import { createInflateRaw, createGunzip } from 'node:zlib';

export const ARCHIVE_LIMITS = { entries: 160, entryBytes: 8 * 1024 * 1024, totalBytes: 24 * 1024 * 1024, ratio: 200 } as const;
export interface ArchiveEntry { name: string; data: Buffer }
const fail = () => new Error('Archive is invalid, encrypted, unsafe, or exceeds extraction limits.');
export function safeArchiveName(name: string): string {
  if (!name || name.length > 512 || /[\u0000-\u001f\u007f\\]/.test(name) || name.startsWith('/') || /^[a-z]:/i.test(name) || name.split('/').some(part => part === '..' || part === '.')) throw fail();
  return name;
}
async function inflate(data: Buffer, limit: number, gzip = false): Promise<Buffer> {
  const stream = gzip ? createGunzip() : createInflateRaw();
  const chunks: Buffer[] = []; let size = 0;
  stream.end(data);
  try {
    for await (const chunk of stream) { size += chunk.length; if (size > limit) throw fail(); chunks.push(chunk); }
    return Buffer.concat(chunks);
  } finally { stream.destroy(); }
}
function crc32(data: Buffer) { let value = 0xffffffff; for (const byte of data) { value ^= byte; for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ value >>> 1 : value >>> 1; } return (value ^ 0xffffffff) >>> 0; }
/** In-memory extraction only: no archive member becomes a filesystem path. */
export async function readZip(data: Buffer): Promise<ArchiveEntry[]> {
  let end = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65557); i--) if (data.readUInt32LE(i) === 0x06054b50 && i + 22 + data.readUInt16LE(i + 20) === data.length) { end = i; break; }
  if (end < 0 || data.readUInt16LE(end + 4) || data.readUInt16LE(end + 6)) throw fail();
  const count = data.readUInt16LE(end + 10), start = data.readUInt32LE(end + 16), length = data.readUInt32LE(end + 12);
  if (!count || count > ARCHIVE_LIMITS.entries || count !== data.readUInt16LE(end + 8) || start + length !== end) throw fail();
  const result: ArchiveEntry[] = []; const names = new Set<string>(); let offset = start, total = 0;
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || data.readUInt32LE(offset) !== 0x02014b50) throw fail();
    const flags = data.readUInt16LE(offset + 8), method = data.readUInt16LE(offset + 10), crc = data.readUInt32LE(offset + 16);
    const compressed = data.readUInt32LE(offset + 20), size = data.readUInt32LE(offset + 24), nameLength = data.readUInt16LE(offset + 28), extra = data.readUInt16LE(offset + 30), comment = data.readUInt16LE(offset + 32), local = data.readUInt32LE(offset + 42);
    const unixType = data.readUInt32LE(offset + 38) >>> 16 & 0xf000;
    if (flags & 1 || ![0, 8].includes(method) || size > ARCHIVE_LIMITS.entryBytes || size > Math.max(1024, compressed * ARCHIVE_LIMITS.ratio) || ![0, 0x4000, 0x8000].includes(unixType) || local >= start || offset + 46 + nameLength + extra + comment > end) throw fail();
    const name = safeArchiveName(new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(offset + 46, offset + 46 + nameLength)));
    offset += 46 + nameLength + extra + comment;
    if (names.has(name)) throw fail(); names.add(name);
    if (local + 30 > start || data.readUInt32LE(local) !== 0x04034b50 || data.readUInt16LE(local + 6) !== flags || data.readUInt16LE(local + 8) !== method) throw fail();
    const localNameLength = data.readUInt16LE(local + 26), localExtra = data.readUInt16LE(local + 28);
    if (!data.subarray(local + 30, local + 30 + localNameLength).equals(Buffer.from(name))) throw fail();
    const contentStart = local + 30 + localNameLength + localExtra;
    if (contentStart + compressed > start || (total += size) > ARCHIVE_LIMITS.totalBytes) throw fail();
    const content = data.subarray(contentStart, contentStart + compressed);
    const bytes = method === 8 ? await inflate(content, size) : Buffer.from(content);
    if (bytes.length !== size || crc32(bytes) !== crc) throw fail();
    if (!name.endsWith('/')) result.push({ name, data: bytes });
  }
  if (offset !== end) throw fail();
  return result;
}
export async function readTar(data: Buffer, gzip = false): Promise<ArchiveEntry[]> {
  const input = gzip ? await inflate(data, ARCHIVE_LIMITS.totalBytes, true) : data;
  const result: ArchiveEntry[] = []; const names = new Set<string>(); let offset = 0, total = 0, count = 0;
  while (offset + 512 <= input.length) {
    const header = input.subarray(offset, offset + 512); if (header.every(byte => byte === 0)) break;
    const field = (start: number, length: number) => header.subarray(start, start + length).toString('utf8').replace(/\0.*$/s, '').trim();
    const number = (start: number, length: number) => { const raw = field(start, length); if (!/^[0-7]+$/.test(raw)) throw fail(); return parseInt(raw, 8); };
    const size = number(124, 12), checksum = number(148, 8), type = field(156, 1);
    if (checksum !== header.reduce((sum, byte, index) => sum + (index >= 148 && index < 156 ? 32 : byte), 0) || !['', '0', '5'].includes(type) || size > ARCHIVE_LIMITS.entryBytes || ++count > ARCHIVE_LIMITS.entries || (total += size) > ARCHIVE_LIMITS.totalBytes) throw fail();
    const name = safeArchiveName([field(345, 155), field(0, 100)].filter(Boolean).join('/'));
    if (names.has(name) || offset + 512 + size > input.length) throw fail(); names.add(name);
    if (type !== '5') result.push({ name, data: Buffer.from(input.subarray(offset + 512, offset + 512 + size)) });
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  if (!count) throw fail();
  return result;
}
export function archiveExtension(name: string) { return /\.(zip|tar|tar\.gz|tgz)$/i.test(name); }
