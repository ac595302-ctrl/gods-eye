import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, scryptSync } from 'node:crypto';
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib';

/** Where groups of rows are kept: each once, compressed, encrypted when there is a key, several in one pack.
 *
 * A group's name is a keyed hash of its content. The place that keeps the packs sees neither content nor names that could
 * be compared with anything, and a damaged or exchanged group is noticed when it is read. Packs never change once written. */
export type RepositoryKeys = { encryption: Buffer; naming: Buffer } | null;
export type ChunkPlace = { pack: string; offset: number; length: number };
export type PackEntry = { bytes: number; sha256: string; chunks: Array<[id: string, offset: number, length: number]> };
export const PACK_BYTES = 32 * 1024 * 1024;
const LEVEL = 10, NONCE = 12, TAG = 16;
export const KEY_PARAMETERS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const;

export function repositoryKeys(passphrase: string, salt: Buffer): NonNullable<RepositoryKeys> {
  const master = scryptSync(passphrase.normalize('NFKC'), salt, 32, KEY_PARAMETERS);
  try { return { encryption: Buffer.from(hkdfSync('sha256', master, salt, 'gods-eye backup encryption', 32)), naming: Buffer.from(hkdfSync('sha256', master, salt, 'gods-eye backup naming', 32)) }; } finally { master.fill(0); }
}

export const chunkId = (keys: RepositoryKeys, plain: Buffer) => (keys ? createHmac('sha256', keys.naming) : createHash('sha256')).update(plain).digest('hex').slice(0, 40);

export function seal(keys: RepositoryKeys, name: string, plain: Buffer): Buffer {
  const packed = zstdCompressSync(plain, { params: { 100: LEVEL } } as never);
  if (!keys) return packed;
  const nonce = randomBytes(NONCE), cipher = createCipheriv('aes-256-gcm', keys.encryption, nonce);
  cipher.setAAD(Buffer.from(name));
  return Buffer.concat([nonce, cipher.update(packed), cipher.final(), cipher.getAuthTag()]);
}

export function unseal(keys: RepositoryKeys, name: string, sealed: Buffer): Buffer {
  if (!keys) return zstdDecompressSync(sealed);
  const decipher = createDecipheriv('aes-256-gcm', keys.encryption, sealed.subarray(0, NONCE));
  decipher.setAAD(Buffer.from(name));
  decipher.setAuthTag(sealed.subarray(sealed.length - TAG));
  return zstdDecompressSync(Buffer.concat([decipher.update(sealed.subarray(NONCE, sealed.length - TAG)), decipher.final()]));
}

/** Gathers new groups into packs and hands each full pack over. */
export class PackWriter {
  private parts: Buffer[] = [];
  private entries: PackEntry['chunks'] = [];
  private size = 0;
  readonly packs: Record<string, PackEntry> = {};
  readonly places = new Map<string, ChunkPlace>();
  added = { chunks: 0, plain: 0, stored: 0 };

  constructor(private readonly keys: RepositoryKeys, known: ReadonlyMap<string, ChunkPlace>, private readonly write: (bytes: Buffer) => Promise<string>, private readonly packBytes = PACK_BYTES) {
    for (const [id, place] of known) this.places.set(id, place);
  }

  /** Stores a group unless it is kept already; returns its name. */
  async put(plain: Buffer): Promise<string> {
    const id = chunkId(this.keys, plain);
    if (this.places.has(id)) return id;
    const sealed = seal(this.keys, id, plain);
    this.places.set(id, { pack: '', offset: this.size, length: sealed.length });
    this.entries.push([id, this.size, sealed.length]);
    this.parts.push(sealed);
    this.size += sealed.length;
    this.added.chunks++; this.added.plain += plain.length; this.added.stored += sealed.length;
    if (this.size >= this.packBytes) await this.flush();
    return id;
  }

  async flush() {
    if (!this.entries.length) return;
    const bytes = Buffer.concat(this.parts), pack = await this.write(bytes);
    this.packs[pack] = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), chunks: this.entries };
    for (const [id, offset, length] of this.entries) this.places.set(id, { pack, offset, length });
    this.parts = []; this.entries = []; this.size = 0;
  }
}

/** Packs held while groups are read: after some weeks the groups of one table lie in the packs of many backups, and each
 * change of pack would otherwise fetch and check one again. */
const HELD_BYTES = 512 * 1024 * 1024;

/** Reads groups back, checking each by its name. */
export class PackReader {
  private readonly places = new Map<string, ChunkPlace>();
  private readonly held = new Map<string, Buffer>();
  private heldBytes = 0;
  constructor(private readonly keys: RepositoryKeys, packs: Readonly<Record<string, PackEntry>>, private readonly read: (pack: string) => Promise<Buffer>) {
    for (const [pack, entry] of Object.entries(packs)) for (const [id, offset, length] of entry.chunks) this.places.set(id, { pack, offset, length });
    this.entries = packs;
  }
  private readonly entries: Readonly<Record<string, PackEntry>>;

  async get(id: string): Promise<Buffer> {
    const place = this.places.get(id);
    if (!place) throw Error('A stored group of rows is missing.');
    const bytes = this.held.get(place.pack) ?? await this.fetch(place.pack);
    // The pack read last is the last to go.
    this.held.delete(place.pack);
    this.held.set(place.pack, bytes);
    const plain = unseal(this.keys, id, bytes.subarray(place.offset, place.offset + place.length));
    if (chunkId(this.keys, plain) !== id) throw Error('A stored group of rows is damaged.');
    return plain;
  }

  private async fetch(pack: string) {
    const bytes = await this.read(pack), entry = this.entries[pack];
    if (bytes.length !== entry.bytes || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) throw Error('A stored pack is damaged.');
    this.heldBytes += bytes.length;
    for (const [name, older] of this.held) { if (this.heldBytes <= HELD_BYTES) break; this.held.delete(name); this.heldBytes -= older.length; }
    return bytes;
  }
}

export const knownPlaces = (packs: Readonly<Record<string, PackEntry>>) => {
  const places = new Map<string, ChunkPlace>();
  for (const [pack, entry] of Object.entries(packs)) for (const [id, offset, length] of entry.chunks) places.set(id, { pack, offset, length });
  return places;
};
