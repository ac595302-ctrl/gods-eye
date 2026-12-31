import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import zlib from 'node:zlib';
import { promisify } from 'node:util';

/** Immutable cold-tier segment (27 Nov 2026): one file in Google Drive holding the exact text of up to a few thousand
 * Memory payload values, compressed and then encrypted.
 *
 *   plaintext  = u32 BE index length + index JSON + the values' UTF-8 bytes, concatenated
 *   index      = { schema, table, column, rows: [{ id, offset, length, sha256 }] } (offsets into the value area)
 *   body       = zstd level 9 over the plaintext (one frame, checksum on; whole-segment redundancy: 12.7x measured
 *                on real-shaped admission payloads against 3.8x per row)
 *   file       = 'GECS1\n' + 12-byte IV + AES-256-GCM(body) + 16-byte tag, AAD = the 6-byte magic
 *   segment id = SHA-256 of the whole file (content-addressed; the name in Drive)
 *
 * The key is derived from the Memory key (HKDF-SHA256, info `gods-eye.memory-cold-tier.v1`), which the Memory
 * recovery archive already carries, so a restored profile can read its segments. Without a Memory key there is no
 * cold tier. Compression and decompression use zlib's thread pool, not the main thread. */
export const SEGMENT_MAGIC = Buffer.from('GECS1\n', 'latin1');
export const SEGMENT_SCHEMA = 'gods-eye.memory-cold-segment/v1';
export const SEGMENT_MAX_PLAIN_BYTES = 64 * 1024 * 1024;
const zstd = promisify(zlib.zstdCompress), unzstd = promisify(zlib.zstdDecompress);

export class ColdSegmentError extends Error { constructor(message: string) { super(message); this.name = 'ColdSegmentError'; } }

/** A value is text (UTF-8) or bytes (a photo, 20 Dec 2026); the segment stores bytes either way. */
export type SegmentRow = { id: string; text: string } | { id: string; bytes: Buffer };
export type SegmentIndex = { schema: typeof SEGMENT_SCHEMA; table: string; column: string; rows: Array<{ id: string; offset: number; length: number; sha256: string }> };
export type BuiltSegment = { id: string; bytes: Buffer; plainBytes: number; plainSha256: string; index: SegmentIndex };

export const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
export function coldTierKey(memoryKey: Buffer) {
  if (memoryKey.length !== 32) throw new ColdSegmentError('The cold tier needs the 32-byte Memory key.');
  return Buffer.from(hkdfSync('sha256', memoryKey, Buffer.alloc(0), Buffer.from('gods-eye.memory-cold-tier.v1'), 32));
}

export async function buildSegment(key: Buffer, table: string, column: string, rows: SegmentRow[]): Promise<BuiltSegment> {
  if (!rows.length) throw new ColdSegmentError('A segment needs at least one value.');
  const values = rows.map((row) => 'bytes' in row ? row.bytes : Buffer.from(row.text, 'utf8'));
  let offset = 0;
  const index: SegmentIndex = { schema: SEGMENT_SCHEMA, table, column, rows: rows.map((row, i) => { const entry = { id: row.id, offset, length: values[i].length, sha256: sha256(values[i]) }; offset += values[i].length; return entry; }) };
  const indexBytes = Buffer.from(JSON.stringify(index), 'utf8'), head = Buffer.alloc(4);
  head.writeUInt32BE(indexBytes.length);
  const plain = Buffer.concat([head, indexBytes, ...values]);
  if (plain.length > SEGMENT_MAX_PLAIN_BYTES) throw new ColdSegmentError('Segment exceeds its size bound.');
  const body = await zstd(plain, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 9, [zlib.constants.ZSTD_c_checksumFlag]: 1 } } as zlib.ZstdOptions);
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(SEGMENT_MAGIC);
  const bytes = Buffer.concat([SEGMENT_MAGIC, iv, cipher.update(body), cipher.final(), cipher.getAuthTag()]);
  return { id: sha256(bytes), bytes, plainBytes: plain.length, plainSha256: sha256(plain), index };
}

/** Verify (content address, authentication, size, every value's digest) and open a segment. */
export async function openSegment(key: Buffer, expectedId: string, bytes: Buffer): Promise<{ index: SegmentIndex; plain: Buffer; plainSha256: string; value(id: string): string; bytes(id: string): Buffer }> {
  if (sha256(bytes) !== expectedId) throw new ColdSegmentError('The segment does not match its content address.');
  if (bytes.length < SEGMENT_MAGIC.length + 12 + 16 || !bytes.subarray(0, SEGMENT_MAGIC.length).equals(SEGMENT_MAGIC)) throw new ColdSegmentError('Not a Memory cold segment.');
  let body: Buffer;
  try {
    const iv = bytes.subarray(6, 18), tag = bytes.subarray(bytes.length - 16), decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(SEGMENT_MAGIC); decipher.setAuthTag(tag);
    body = Buffer.concat([decipher.update(bytes.subarray(18, bytes.length - 16)), decipher.final()]);
  } catch { throw new ColdSegmentError('The segment failed authentication (wrong key or damaged file).'); }
  const plain = await unzstd(body, { maxOutputLength: SEGMENT_MAX_PLAIN_BYTES } as zlib.ZstdOptions).catch((error) => { throw new ColdSegmentError('The segment could not be decompressed: ' + (error as Error).message); });
  const indexLength = plain.readUInt32BE(0), index = JSON.parse(plain.subarray(4, 4 + indexLength).toString('utf8')) as SegmentIndex;
  if (index.schema !== SEGMENT_SCHEMA || !Array.isArray(index.rows)) throw new ColdSegmentError('Unsupported segment index.');
  const area = plain.subarray(4 + indexLength), byId = new Map(index.rows.map((row) => [row.id, row]));
  for (const row of index.rows) if (row.offset + row.length > area.length || sha256(area.subarray(row.offset, row.offset + row.length)) !== row.sha256) throw new ColdSegmentError('A value in the segment failed its digest.');
  return {
    index, plain, plainSha256: sha256(plain),
    value(id: string) { return this.bytes(id).toString('utf8'); },
    bytes(id: string) { const row = byId.get(id); if (!row) throw new ColdSegmentError('The segment does not hold that value.'); return Buffer.from(area.subarray(row.offset, row.offset + row.length)); },
  };
}

/** The encrypted manifest that lists committed segments (versioned; its own file in Drive). */
export const MANIFEST_SCHEMA = 'gods-eye.memory-cold-tier/v1';
export type ColdManifest = { schema: typeof MANIFEST_SCHEMA; version: number; createdAt: string; segments: Array<{ id: string; providerFileId: string; bytes: number; md5: string; plainSha256: string; plainBytes: number; rows: number; table: string; column: string; committedAt: string }> };
export function sealManifest(key: Buffer, manifest: ColdManifest) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv), magic = Buffer.from('GECM1\n', 'latin1');
  cipher.setAAD(magic);
  return Buffer.concat([magic, iv, cipher.update(Buffer.from(JSON.stringify(manifest), 'utf8')), cipher.final(), cipher.getAuthTag()]);
}
export function openManifest(key: Buffer, bytes: Buffer): ColdManifest {
  const magic = Buffer.from('GECM1\n', 'latin1');
  if (bytes.length < 34 || !bytes.subarray(0, 6).equals(magic)) throw new ColdSegmentError('Not a Memory cold-tier manifest.');
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(6, 18));
    decipher.setAAD(magic); decipher.setAuthTag(bytes.subarray(bytes.length - 16));
    const manifest = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(18, bytes.length - 16)), decipher.final()]).toString('utf8')) as ColdManifest;
    if (manifest.schema !== MANIFEST_SCHEMA) throw new ColdSegmentError('Unsupported cold-tier manifest.');
    return manifest;
  } catch (error) { throw error instanceof ColdSegmentError ? error : new ColdSegmentError('The manifest failed authentication.'); }
}
