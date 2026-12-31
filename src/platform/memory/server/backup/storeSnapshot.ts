import Database from 'better-sqlite3';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { encodeRows, decodeRows, type CellValue } from './rowCodec';
import { chunksOf, planStore, storedColumns, type ExcludedTable, type SchemaObject, type TablePlan } from './rowChunks';
import { readVector, searchVector } from '../embedding/storedVector';
import { vectorValue } from '../embedding/vectorChunkCompaction';
import { chunkId, PackReader, PackWriter, type ChunkPlace, type PackEntry, type RepositoryKeys } from './repository';
import { largeChunkDataPath, largeChunkPath, largeOriginalRows } from '../../../workspace/server/largeOriginalChunks';

/** One moment of a store: its schema and, for each table, the groups of rows it held (rowChunks.ts).
 *
 * Reading needs no copy of the store: one read transaction sees one moment while the app goes on writing. A snapshot is
 * checked by its own content: a restored store, cut into groups again, gives the same names for every group. */
export const SNAPSHOT_SCHEMA = 'gods-eye.store-snapshot/v3';
export type StoredTable = { plan: TablePlan; rows: number; chunks: string[] };
/** A file kept with the store in the same packs (3 Dec 2026: saved chats and their Codex thread files). `path` is relative
 * to the app's data folder. */
export type StoredFile = { path: string; bytes: number; sha256: string; chunks: string[] };
/** A file to keep. `database`: copied through SQLite, so that a database in use is kept whole. `without-sealed`: JSON whose
 * `sealed` fields (webhook addresses) are left out: sign-ins are not backup content. */
export type BackupFile = { path: string; file: string; how?: 'database' | 'without-sealed' };
const FILE_PART = 4 * 1024 * 1024;
export type StoreSnapshot = {
  schema: typeof SNAPSHOT_SCHEMA; createdAt: string;
  settings: { user_version: number; application_id: number; page_size: number; encoding: string; auto_vacuum: number };
  objects: SchemaObject[]; tables: StoredTable[]; excluded: ExcludedTable[];
  /** Every pack this snapshot needs, so that a snapshot can be read without any other. */
  packs: Record<string, PackEntry>;
  files?: StoredFile[];
};
/** Large originals carried as chunk files, how many already are in Google Drive (coldFiles.ts), and how many could not be
 * carried (a chunk file was gone or had another size). */
export type LargeOriginalsKept = { count: number; bytes: number; missing: number; missingBytes: number; inDrive?: number };
export type SnapshotResult = { snapshot: StoreSnapshot; rows: number; chunks: number; plainBytes: number; addedChunks: number; addedBytes: number; ms: number; largeOriginals: LargeOriginalsKept };

export async function createSnapshot(input: {
  file: string; keys: RepositoryKeys; previous?: StoreSnapshot | null; withoutCredentials?: readonly string[]; packBytes?: number;
  /** Packs that hold little of the current store: their groups are written again, so that the old pack can go. */
  retire?: ReadonlySet<string>;
  /** Files kept with the store, read after its rows; a file that is gone by then is left out. */
  files?: ReadonlyArray<BackupFile>;
  /** Data paths of files that are only in Google Drive; `cold-files.json`, which is kept, says where. */
  inDrive?: ReadonlySet<string>;
  /** The data folder's large-original directory: each large original the store names travels as its chunk files, read
   * in the same moment as the rows (F-250). Left out, large originals are not carried. */
  largeOriginalsRoot?: string;
  writePack(bytes: Buffer): Promise<string>; onProgress?(done: { table: string; rows: number; addedBytes: number }): void; signal?: AbortSignal;
}): Promise<SnapshotResult> {
  const started = performance.now(), db = new Database(input.file, { readonly: true, fileMustExist: true });
  try {
    db.pragma('cache_size = -32768');
    db.exec('BEGIN');
    const spans = Object.fromEntries((input.previous?.tables || []).map(table => [table.plan.name, table.plan.span]));
    const plan = planStore(db, { spans, withoutCredentials: input.withoutCredentials });
    const known = new Map<string, ChunkPlace>();
    for (const [pack, entry] of Object.entries(input.previous?.packs || {})) if (!input.retire?.has(pack)) for (const [id, offset, length] of entry.chunks) known.set(id, { pack, offset, length });
    const writer = new PackWriter(input.keys, known, input.writePack, input.packBytes), tables: StoredTable[] = [];
    let rows = 0, chunks = 0, plainBytes = 0;
    for (const table of plan.tables) {
      const stored: StoredTable = { plan: table, rows: 0, chunks: [] };
      for (const chunk of chunksOf(db, table)) {
        input.signal?.throwIfAborted();
        stored.chunks.push(await writer.put(chunk.bytes));
        stored.rows += chunk.rows; plainBytes += chunk.bytes.length;
      }
      rows += stored.rows; chunks += stored.chunks.length;
      tables.push(stored);
      input.onProgress?.({ table: table.name, rows, addedBytes: writer.added.stored });
    }
    const files: StoredFile[] = [];
    for (const item of input.files || []) {
      input.signal?.throwIfAborted();
      const stored = await storeItem(writer, item);
      if (stored) { files.push(stored); plainBytes += stored.bytes; chunks += stored.chunks.length; }
    }
    const largeOriginals: LargeOriginalsKept = { count: 0, bytes: 0, missing: 0, missingBytes: 0 };
    if (input.largeOriginalsRoot) for (const original of largeOriginalRows(db)) {
      const kept: StoredFile[] = []; let away = 0;
      for (const chunk of original.chunks) {
        input.signal?.throwIfAborted();
        const stored = await storeFile(writer, largeChunkDataPath(original.id, chunk.n), largeChunkPath(input.largeOriginalsRoot, original.id, chunk.n));
        if (!stored && input.inDrive?.has(largeChunkDataPath(original.id, chunk.n))) { away++; continue; }
        if (!stored || stored.bytes !== chunk.storedBytes) { kept.length = 0; away = 0; break; }
        kept.push(stored);
      }
      if (kept.length + away !== original.chunks.length) { largeOriginals.missing++; largeOriginals.missingBytes += original.bytes; continue; }
      files.push(...kept); largeOriginals.count++; largeOriginals.bytes += original.bytes; if (away) largeOriginals.inDrive = (largeOriginals.inDrive || 0) + 1;
      for (const stored of kept) { plainBytes += stored.bytes; chunks += stored.chunks.length; }
    }
    await writer.flush();
    db.exec('COMMIT');
    const used = new Set([...tables.flatMap(table => table.chunks), ...files.flatMap(file => file.chunks)]), packs: Record<string, PackEntry> = {};
    for (const [pack, entry] of [...Object.entries(input.previous?.packs || {}), ...Object.entries(writer.packs)]) {
      if (entry.chunks.some(([id]) => used.has(id) && writer.places.get(id)?.pack === pack)) packs[pack] = entry;
    }
    const setting = (name: string) => db.pragma(name, { simple: true });
    return {
      snapshot: {
        schema: SNAPSHOT_SCHEMA, createdAt: new Date().toISOString(), objects: plan.schema, tables, excluded: plan.excluded, packs, ...(files.length ? { files } : {}),
        settings: { user_version: Number(setting('user_version')), application_id: Number(setting('application_id')), page_size: Number(setting('page_size')), encoding: String(setting('encoding')), auto_vacuum: Number(setting('auto_vacuum')) },
      },
      rows, chunks, plainBytes, addedChunks: writer.added.chunks, addedBytes: writer.added.stored, ms: Math.round(performance.now() - started), largeOriginals,
    };
  } finally { db.close(); }
}

/** How much of each pack the snapshot still uses. */
export function packUse(snapshot: StoreSnapshot) {
  const used = new Set([...snapshot.tables.flatMap(table => table.chunks), ...(snapshot.files || []).flatMap(file => file.chunks)]);
  return Object.entries(snapshot.packs).map(([pack, entry]) => ({ pack, bytes: entry.bytes, used: entry.chunks.reduce((sum, [id, , length]) => sum + (used.has(id) ? length : 0), 0) }));
}

const safeRelative = (value: string) => typeof value === 'string' && value.length > 0 && value.length < 1024 && !path.isAbsolute(value) && !value.split(/[\\/]/).some(part => part === '..' || part === '');

async function storeItem(writer: PackWriter, item: BackupFile): Promise<StoredFile | null> {
  if (!item.how) return storeFile(writer, item.path, item.file);
  if (!fs.existsSync(item.file)) return null;
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-backup-file-')), copy = path.join(folder, 'copy');
  try {
    if (item.how === 'database') { const db = new Database(item.file, { readonly: true, fileMustExist: true }); try { db.prepare('VACUUM INTO ?').run(copy); } finally { db.close(); } }
    else fs.writeFileSync(copy, JSON.stringify(JSON.parse(fs.readFileSync(item.file, 'utf8'), (name, value) => name === 'sealed' ? undefined : value)), { mode: 0o600 });
    return await storeFile(writer, item.path, copy);
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
}
async function storeFile(writer: PackWriter, relative: string, file: string): Promise<StoredFile | null> {
  if (!safeRelative(relative)) throw Error(`Not a relative data path: ${relative}`);
  let handle: fs.promises.FileHandle;
  try { handle = await fs.promises.open(file, 'r'); } catch { return null; }
  try {
    const hash = createHash('sha256'), chunks: string[] = [], part = Buffer.alloc(FILE_PART);
    let bytes = 0;
    for (;;) {
      const { bytesRead } = await handle.read(part, 0, FILE_PART, bytes);
      if (!bytesRead) break;
      const piece = Buffer.from(part.subarray(0, bytesRead));
      hash.update(piece); chunks.push(await writer.put(piece)); bytes += bytesRead;
    }
    return { path: relative.split(path.sep).join('/'), bytes, sha256: hash.digest('hex'), chunks };
  } finally { await handle.close(); }
}

/** Reads the snapshot's files back and checks each against its size and hash. With `directory`, writes them there under
 * their data paths; files that already exist there are not replaced. */
export async function restoreFiles(input: { snapshot: StoreSnapshot; keys: RepositoryKeys; readPack(pack: string): Promise<Buffer>; directory?: string; signal?: AbortSignal }) {
  const reader = new PackReader(input.keys, input.snapshot.packs, input.readPack);
  let files = 0, bytes = 0;
  for (const file of input.snapshot.files || []) {
    input.signal?.throwIfAborted();
    if (!safeRelative(file.path)) throw Error(`A stored file has an unsafe path: ${file.path}`);
    const hash = createHash('sha256'), parts: Buffer[] = [];
    let size = 0;
    for (const id of file.chunks) { const part = await reader.get(id); hash.update(part); size += part.length; if (input.directory) parts.push(part); }
    if (hash.digest('hex') !== file.sha256 || size !== file.bytes) throw Error(`${file.path} did not come back as it was stored.`);
    if (input.directory) {
      const target = path.join(input.directory, ...file.path.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.writeFileSync(target, Buffer.concat(parts), { mode: 0o600, flag: 'wx' });
    }
    files++; bytes += file.bytes;
  }
  return { files, bytes };
}

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** Writes a snapshot as a new store: rows in order, then indexes, so that the new file is also a tidy one. */
export async function restoreSnapshot(input: { snapshot: StoreSnapshot; keys: RepositoryKeys; target: string; readPack(pack: string): Promise<Buffer>; root?: string; onProgress?(done: { table: string; rows: number }): void; signal?: AbortSignal }) {
  const { snapshot } = input;
  if (snapshot.schema !== SNAPSHOT_SCHEMA) throw Error('This snapshot was written by another version.');
  if (fs.existsSync(input.target)) throw Error('Restore into a file that does not exist yet.');
  const reader = new PackReader(input.keys, snapshot.packs, input.readPack), db = new Database(input.target);
  let complete = false, rows = 0;
  try {
    db.pragma(`page_size = ${snapshot.settings.page_size}`); db.pragma(`encoding = '${snapshot.settings.encoding}'`); db.pragma(`auto_vacuum = ${snapshot.settings.auto_vacuum}`);
    db.pragma('journal_mode = OFF'); db.pragma('synchronous = OFF'); db.pragma('foreign_keys = OFF'); db.pragma('cache_size = -262144');
    db.unsafeMode(true); // the full-text index's own tables are written as they were
    const vectors = snapshot.objects.filter(object => /USING\s+vec0/i.test(object.sql || ''));
    const shadow = (name: string, owners: SchemaObject[]) => owners.some(owner => name.startsWith(owner.name + '_'));
    const virtual = snapshot.objects.filter(object => object.type === 'table' && /^CREATE VIRTUAL/i.test(object.sql || '') && !vectors.includes(object));
    db.exec('BEGIN');
    for (const object of virtual) db.exec(object.sql!); // full-text tables make their own tables
    for (const object of snapshot.objects) if (object.type === 'table' && object.sql && !virtual.includes(object) && !vectors.includes(object) && !object.name.startsWith('sqlite_') && !shadow(object.name, [...virtual, ...vectors])) db.exec(object.sql);
    if (snapshot.tables.some(table => table.plan.name === 'sqlite_stat1')) db.exec('ANALYZE sqlite_schema');
    db.exec('COMMIT');
    for (const table of snapshot.tables) {
      const { plan } = table, columns = storedColumns(plan);
      const exists = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(plan.name);
      if (!exists) throw Error(`${plan.name} could not be made again.`);
      db.exec('BEGIN');
      db.exec(`DELETE FROM ${quoted(plan.name)}`);
      const insert = db.prepare(`INSERT INTO ${quoted(plan.name)}(${columns.map(column => (column === 'rowid' ? 'rowid' : quoted(column))).join(', ')}) VALUES(${columns.map(() => '?').join(', ')})`);
      let stored = 0;
      for (const id of table.chunks) {
        input.signal?.throwIfAborted();
        for (const row of decodeRows(await reader.get(id))) { insert.run(...row); stored++; }
      }
      db.exec('COMMIT');
      if (stored !== table.rows) throw Error(`${plan.name}: ${stored} of ${table.rows} rows.`);
      rows += stored;
      input.onProgress?.({ table: plan.name, rows });
    }
    db.exec('BEGIN');
    for (const type of ['index', 'view', 'trigger']) for (const object of snapshot.objects) if (object.type === type && object.sql) db.exec(object.sql);
    db.exec('COMMIT');
    db.unsafeMode(false);
    const derived = fillVectors(db, vectors, input.root);
    db.pragma(`user_version = ${snapshot.settings.user_version}`); db.pragma(`application_id = ${snapshot.settings.application_id}`);
    db.pragma('synchronous = FULL'); db.pragma('journal_mode = WAL');
    complete = true;
    return { rows, tables: snapshot.tables.length, derived };
  } finally { db.close(); if (!complete) for (const suffix of ['', '-wal', '-shm', '-journal']) fs.rmSync(input.target + suffix, { force: true }); }
}

/** The vector tables are made again from the vectors stored with their items. Without the extension the app makes them. */
function fillVectors(db: Database.Database, vectors: SchemaObject[], root = process.cwd()) {
  if (!vectors.length) return { tables: 0, vectors: 0 };
  try { (createRequire(path.join(root, 'package.json'))('sqlite-vec') as { load(db: Database.Database): void }).load(db); } catch { return { tables: 0, vectors: 0, left: 'The vector index is made again by the app.' }; }
  let count = 0;
  for (const object of vectors) {
    const [, small, space] = /^memory_embedding_vec(8?)_([0-9a-f]+)$/.exec(object.name) || [];
    // A store in the middle of vectorTableUpgrade.ts has both tables; the new one then holds every row.
    if (!small && vectors.some(other => other.name === `memory_embedding_vec8_${space}`)) continue;
    db.exec(object.sql!);
    const dimensions = space && (db.prepare('SELECT dimensions FROM memory_embedding_spaces WHERE space_id LIKE ?').pluck().get(`emb_${space}%`) as number | undefined);
    if (!dimensions) continue;
    const insert = db.prepare(`INSERT INTO ${quoted(object.name)}(rowid, embedding) VALUES(?, ${vectorValue(object.name)})`);
    const page = db.prepare("SELECT rowid AS id, vector FROM memory_embedding_items WHERE rowid > ? AND space_id LIKE ? AND vector IS NOT NULL AND status = 'indexed' ORDER BY rowid LIMIT 2000");
    const fill = db.transaction((after: number) => {
      const rows = page.all(after, `emb_${space}%`) as Array<{ id: number; vector: Buffer }>;
      for (const row of rows) {
        const vector = readVector(row.vector, dimensions);
        insert.run(BigInt(row.id), small ? searchVector(vector) : Buffer.from(vector.buffer));
        count++;
      }
      return rows.at(-1)?.id;
    });
    for (let after: number | undefined = 0; after !== undefined;) after = fill(after);
  }
  return { tables: vectors.length, vectors: count };
}

/** Cuts a store into groups again and compares every group's name with the snapshot: the same names, the same rows. */
export function compareWithSnapshot(file: string, snapshot: StoreSnapshot, keys: RepositoryKeys) {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    db.exec('BEGIN');
    let rows = 0;
    for (const table of snapshot.tables) {
      let at = 0;
      for (const chunk of chunksOf(db, table.plan)) { if (chunkId(keys, chunk.bytes) !== table.chunks[at++]) throw Error(`${table.plan.name}: the rows are not the same.`); rows += chunk.rows; }
      if (at !== table.chunks.length) throw Error(`${table.plan.name}: rows are missing.`);
    }
    const objects = (sql: unknown[]) => JSON.stringify([...sql].map(object => { const { type, name, sql: text } = object as SchemaObject; return [type, name, text]; }).sort());
    const now = db.prepare('SELECT type, name, tbl_name, sql FROM sqlite_schema').all() as SchemaObject[];
    const without = (list: SchemaObject[]) => list.filter(object => !snapshot.excluded.some(table => table.name === object.name || table.name === object.tbl_name));
    const vectorNames = snapshot.objects.filter(object => /USING\s+vec0/i.test(object.sql || '')).map(object => object.name);
    const comparable = (list: SchemaObject[]) => without(list).filter(object => !vectorNames.includes(object.name) && !vectorNames.some(name => object.name.startsWith(name + '_') || object.tbl_name.startsWith(name + '_')));
    if (objects(comparable(now)) !== objects(comparable(snapshot.objects))) throw Error('The schema is not the same.');
    return { rows, tables: snapshot.tables.length };
  } finally { db.close(); }
}

export type { CellValue };
export { encodeRows };
