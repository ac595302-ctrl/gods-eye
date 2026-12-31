import Database from 'better-sqlite3';
import { smallPageCache } from '../../../platform/process/server/pageCaches';
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { Express, RequestHandler } from 'express';
import { PMTILES_COMPRESSION, PMTILES_TILE_TYPE, PmtilesArchive, type RangeReader } from '../runtime/tiles/pmtilesArchive';
import { MAX_TILE_ZOOM } from '../runtime/tiles/tileMath';

/** World Map tile archives and their disk cache (out/world-model/STREAMING.md sections 4 and 5).
 *
 * - Local archives: `*.pmtiles` files in `<app data>/world-tiles/archives`, read by byte range. This is where the
 *   approved worldwide low-zoom base (z0-z6) lives; nothing is bundled and nothing is downloaded here.
 * - Remote archives: listed in `<app data>/world-tiles/sources.json` (https only), read by HTTP Range. None is listed
 *   until the owner decides where higher zooms are hosted. Their tiles go into a disk cache with a byte cap, least
 *   recently used first, keyed by archive revision (ETag), so a new revision never serves an old tile.
 * Tiles are served exactly as stored (with their compression), with an ETag. Rebuildable map data, never Memory. */

export interface TileSourceInfo { id: string; kind: 'local' | 'remote'; revision: string; minZoom: number; maxZoom: number; tileType: string; compression: string;
  bounds: [number, number, number, number]; attribution: string | null; licence: string | null }

const TILE_TYPES: Record<number, { name: string; contentType: string }> = {
  [PMTILES_TILE_TYPE.mvt]: { name: 'mvt', contentType: 'application/vnd.mapbox-vector-tile' }, [PMTILES_TILE_TYPE.png]: { name: 'png', contentType: 'image/png' },
  [PMTILES_TILE_TYPE.jpeg]: { name: 'jpeg', contentType: 'image/jpeg' }, [PMTILES_TILE_TYPE.webp]: { name: 'webp', contentType: 'image/webp' }, [PMTILES_TILE_TYPE.avif]: { name: 'avif', contentType: 'image/avif' },
};
const COMPRESSION_NAMES: Record<number, string> = { 0: 'unknown', 1: 'none', 2: 'gzip', 3: 'brotli', 4: 'zstd' };
const SOURCE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

export async function decompressInternal(bytes: Uint8Array, compression: number) {
  if (compression === PMTILES_COMPRESSION.none || compression === PMTILES_COMPRESSION.unknown) return bytes;
  if (compression === PMTILES_COMPRESSION.gzip) return new Uint8Array(gunzipSync(bytes));
  throw Error(`PMTiles directory compression ${COMPRESSION_NAMES[compression] || compression} is not supported.`);
}

export function fileRangeReader(file: string): RangeReader {
  const stat = fs.statSync(file);
  return { revision: `file:${stat.size}:${Math.round(stat.mtimeMs)}`, async read(offset, length) {
    const handle = await fs.promises.open(file, 'r');
    try { const buffer = Buffer.alloc(Math.max(0, Math.min(length, stat.size - offset))); await handle.read(buffer, 0, buffer.length, offset); return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.length); }
    finally { await handle.close(); }
  } };
}

export type RangeFetch = (url: string, range: { offset: number; length: number }, signal?: AbortSignal) => Promise<{ status: number; etag: string | null; bytes: Uint8Array }>;
/** An HTTP Range reader. The archive's ETag is its revision; a changed ETag mid-read is refused, never mixed. */
export async function httpRangeReader(url: string, fetchRange: RangeFetch, signal?: AbortSignal): Promise<RangeReader> {
  const first = await fetchRange(url, { offset: 0, length: 16_384 }, signal);
  if (first.status !== 206 && first.status !== 200) throw Error(`The archive answered ${first.status}.`);
  const revision = `etag:${first.etag || 'none'}`, head = first.bytes;
  return { revision, async read(offset, length, readSignal) {
    if (offset + length <= head.length) return head.subarray(offset, offset + length);
    const answer = await fetchRange(url, { offset, length }, readSignal);
    if (answer.status !== 206) throw Error(`The archive answered ${answer.status} to a range request.`);
    if (`etag:${answer.etag || 'none'}` !== revision) throw Object.assign(Error('The archive changed while it was being read.'), { code: 'archive_changed' });
    return answer.bytes;
  } };
}

/** Disk cache of remote tiles: one SQLite file outside Memory, a byte cap, least recently used first. */
export class TileDiskStore {
  private readonly db: Database.Database;
  private total = 0;
  constructor(file: string, private readonly maxBytes = 500_000_000, private readonly now: () => number = Date.now) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = smallPageCache(new Database(file));
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`CREATE TABLE IF NOT EXISTS world_tiles (source TEXT NOT NULL, revision TEXT NOT NULL, z INTEGER NOT NULL, x INTEGER NOT NULL, y INTEGER NOT NULL,
      bytes BLOB, size INTEGER NOT NULL, compression INTEGER NOT NULL, type INTEGER NOT NULL, used_at INTEGER NOT NULL, PRIMARY KEY (source, z, x, y));
      CREATE INDEX IF NOT EXISTS idx_world_tiles_used ON world_tiles(used_at);`);
    this.total = Number((this.db.prepare('SELECT COALESCE(SUM(size), 0) n FROM world_tiles').get() as { n: number }).n);
  }
  get(source: string, revision: string, z: number, x: number, y: number) {
    const row = this.db.prepare('SELECT revision, bytes, compression, type, used_at FROM world_tiles WHERE source = ? AND z = ? AND x = ? AND y = ?').get(source, z, x, y) as any;
    if (!row) return undefined;
    if (row.revision !== revision) { this.drop(source, z, x, y); return undefined; }
    // Recency is written at most once a minute per tile, so reads stay reads.
    if (this.now() - row.used_at > 60_000) this.db.prepare('UPDATE world_tiles SET used_at = ? WHERE source = ? AND z = ? AND x = ? AND y = ?').run(this.now(), source, z, x, y);
    return row.bytes ? { bytes: new Uint8Array(row.bytes), compression: Number(row.compression), type: Number(row.type) } : null;
  }
  put(source: string, revision: string, z: number, x: number, y: number, tile: { bytes: Uint8Array; compression: number; type: number } | null) {
    const size = (tile?.bytes.length || 0) + 64;
    if (size > this.maxBytes / 100) return;
    const old = this.db.prepare('SELECT size FROM world_tiles WHERE source = ? AND z = ? AND x = ? AND y = ?').get(source, z, x, y) as { size: number } | undefined;
    this.db.prepare(`INSERT INTO world_tiles (source, revision, z, x, y, bytes, size, compression, type, used_at) VALUES (?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(source, z, x, y) DO UPDATE SET revision = excluded.revision, bytes = excluded.bytes, size = excluded.size, compression = excluded.compression, type = excluded.type, used_at = excluded.used_at`)
      .run(source, revision, z, x, y, tile ? Buffer.from(tile.bytes) : null, size, tile?.compression ?? 0, tile?.type ?? 0, this.now());
    this.total += size - (old?.size || 0);
    if (this.total > this.maxBytes) this.evict(Math.floor(this.maxBytes * .9));
  }
  /** Every tile of an older revision of a source goes at once. */
  invalidate(source: string, revision: string) {
    const removed = this.db.prepare('DELETE FROM world_tiles WHERE source = ? AND revision <> ? RETURNING size').all(source, revision) as { size: number }[];
    this.total -= removed.reduce((sum, row) => sum + row.size, 0);
    return removed.length;
  }
  stats() { return { tiles: Number((this.db.prepare('SELECT COUNT(*) n FROM world_tiles').get() as any).n), bytes: this.total, maxBytes: this.maxBytes }; }
  close() { this.db.close(); }
  private drop(source: string, z: number, x: number, y: number) {
    const row = this.db.prepare('DELETE FROM world_tiles WHERE source = ? AND z = ? AND x = ? AND y = ? RETURNING size').get(source, z, x, y) as { size: number } | undefined;
    if (row) this.total -= row.size;
  }
  private evict(target: number) {
    const rows = this.db.prepare('SELECT source, z, x, y, size FROM world_tiles ORDER BY used_at, rowid LIMIT 5000').all() as any[];
    const remove = this.db.prepare('DELETE FROM world_tiles WHERE source = ? AND z = ? AND x = ? AND y = ?');
    this.db.transaction(() => { for (const row of rows) { if (this.total <= target) break; remove.run(row.source, row.z, row.x, row.y); this.total -= row.size; } })();
  }
}

/** `fileRevision`: a local archive's size and time when it was opened; a changed file opens a new archive. */
type Source = { info: Omit<TileSourceInfo, 'revision' | 'minZoom' | 'maxZoom' | 'tileType' | 'compression' | 'bounds'>; archive: Promise<PmtilesArchive>; fileRevision?: string };

export class WorldTileService {
  private sources = new Map<string, Source>();
  private scannedAt = 0;
  constructor(private readonly options: { directory: string; store?: TileDiskStore; fetchRange?: RangeFetch; now?: () => number }) {}

  async list(): Promise<TileSourceInfo[]> {
    this.scan();
    const out: TileSourceInfo[] = [];
    for (const [id, source] of this.sources) {
      try {
        const archive = await source.archive, header = await archive.readHeader();
        out.push({ ...source.info, id, revision: archive.revision, minZoom: header.minZoom, maxZoom: header.maxZoom, tileType: TILE_TYPES[header.tileType]?.name || 'unknown',
          compression: COMPRESSION_NAMES[header.tileCompression] || 'unknown', bounds: header.bounds });
      } catch (error) { console.warn(`Tile archive ${id} unreadable:`, error instanceof Error ? error.message : error); }
    }
    return out;
  }

  /** One tile: from the disk cache for remote archives, else from the archive. null when the archive has no tile there. */
  async tile(id: string, z: number, x: number, y: number, signal?: AbortSignal) {
    this.scan();
    const source = this.sources.get(id);
    if (!source) return undefined;
    const archive = await source.archive;
    const remote = source.info.kind === 'remote' && this.options.store;
    if (remote) {
      const cached = this.options.store!.get(id, archive.revision, z, x, y);
      if (cached !== undefined) return { tile: cached, revision: archive.revision, from: 'disk' as const };
    }
    try {
      const tile = await archive.getTile(z, x, y, signal);
      if (remote) this.options.store!.put(id, archive.revision, z, x, y, tile);
      return { tile, revision: archive.revision, from: remote ? 'remote' as const : 'archive' as const };
    } catch (error) {
      // A changed remote archive: forget it, so the next request reads the new revision's header.
      if ((error as { code?: string }).code === 'archive_changed') { this.sources.delete(id); this.scannedAt = 0; }
      throw error;
    }
  }

  /** Archives are discovered from the folder (and the remote list) at most once every 30 s. */
  private scan() {
    const now = (this.options.now || Date.now)();
    if (now - this.scannedAt < 30_000) return;
    this.scannedAt = now;
    const dir = path.join(this.options.directory, 'archives'), next = new Map<string, Source>();
    for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
      const id = name.replace(/\.pmtiles$/, '');
      if (!name.endsWith('.pmtiles') || !SOURCE_ID.test(id)) continue;
      const file = path.join(dir, name), reader = fileRangeReader(file), held = this.sources.get(id);
      next.set(id, held?.info.kind === 'local' && held.fileRevision === reader.revision ? held
        : { info: { id, kind: 'local', attribution: null, licence: null }, archive: Promise.resolve(new PmtilesArchive(reader, decompressInternal)), fileRevision: reader.revision });
    }
    const listed = path.join(this.options.directory, 'sources.json');
    if (fs.existsSync(listed) && this.options.fetchRange) {
      let entries: any[] = [];
      try { entries = JSON.parse(fs.readFileSync(listed, 'utf8')); } catch { console.warn('world-tiles/sources.json is not readable JSON.'); }
      for (const entry of Array.isArray(entries) ? entries.slice(0, 20) : []) {
        const id = String(entry?.id || ''), url = String(entry?.url || '');
        if (!SOURCE_ID.test(id) || next.has(id) || !/^https:\/\//.test(url)) continue;
        const held = this.sources.get(id);
        next.set(id, held?.info.kind === 'remote' ? held : { info: { id, kind: 'remote', attribution: typeof entry.attribution === 'string' ? entry.attribution.slice(0, 300) : null, licence: typeof entry.licence === 'string' ? entry.licence.slice(0, 60) : null },
          archive: httpRangeReader(url, this.options.fetchRange).then(reader => new PmtilesArchive(reader, decompressInternal)) });
      }
    }
    this.sources = next;
    for (const [id, source] of next) if (source.info.kind === 'remote' && this.options.store) void source.archive.then(archive => this.options.store!.invalidate(id, archive.revision)).catch(() => this.sources.delete(id));
  }
}

export function registerWorldTileRoutes(app: Express, deps: { read: RequestHandler; service: () => WorldTileService }) {
  app.get('/api/world-map/tiles', deps.read, async (_req, res) => {
    try { res.json({ sources: await deps.service().list() }); } catch (error) { res.status(500).json({ error: error instanceof Error ? error.message : 'Tile sources unreadable.' }); }
  });
  app.get('/api/world-map/tiles/:source/:z/:x/:y', deps.read, async (req, res) => {
    const z = Number(req.params.z), x = Number(req.params.x), y = Number(String(req.params.y).replace(/\.[a-z]+$/, ''));
    if (!SOURCE_ID.test(req.params.source) || !Number.isInteger(z) || z < 0 || z > MAX_TILE_ZOOM || !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) {
      return void res.status(400).json({ error: 'Invalid tile.' });
    }
    try {
      const found = await deps.service().tile(req.params.source, z, x, y);
      if (found === undefined) return void res.status(404).json({ error: 'No such tile archive.' });
      const etag = `"${found.revision}:${z}/${x}/${y}"`;
      res.setHeader('ETag', etag); res.setHeader('Cache-Control', 'private, max-age=3600'); res.setHeader('X-Tile-From', found.from);
      if (req.headers['if-none-match'] === etag) return void res.status(304).end();
      if (!found.tile) return void res.status(204).end();
      res.setHeader('Content-Type', TILE_TYPES[found.tile.type]?.contentType || 'application/octet-stream');
      if (found.tile.compression === PMTILES_COMPRESSION.gzip) res.setHeader('Content-Encoding', 'gzip');
      else if (found.tile.compression === PMTILES_COMPRESSION.brotli) res.setHeader('Content-Encoding', 'br');
      res.end(Buffer.from(found.tile.bytes.buffer, found.tile.bytes.byteOffset, found.tile.bytes.byteLength));
    } catch (error) {
      res.status(502).json({ error: error instanceof Error ? error.message : 'Tile unreadable.' });
    }
  });
}
