import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { brotliCompress, brotliDecompress, constants as zlibConstants } from 'node:zlib';
import type Database from 'better-sqlite3';
import { decryptLocalBytes, decryptLocalSecret, encryptLocalBytes, encryptLocalSecret, getWorkspaceDb } from '../../workspace/server/workspaceStore';
import {
  DATASET_LIMITS, LIVE_DATASET_CONTRACT, isDatasetId,
  type DatasetBinding, type DatasetBindingInput, type DatasetEvent, type DatasetEventKind, type DatasetRevision, type DatasetRow,
  type DatasetCheckResult, type DatasetGraphRecord, type DatasetRowsPage, type DatasetSummary, type LiveDataset, type SheetDatasetLink,
} from '../shared/datasetContract';
import { rowFromText } from '../shared/datasetTable';
import { openRow } from './datasetRowCrypto';

/**
 * Live dataset store (F-407 Phase A). Canonical owner of live datasets: definitions, numbered revisions, row versions,
 * consumer bindings, change events and the original file of each revision. Declared (standards, "New persistence"):
 * - Identity: dataset ID `ds_<uuid>`; revision numbers 1, 2, …; a row is identified by its declared key, versioned by
 *   [valid_from, valid_to) revision numbers. A revision becomes visible only when `acceptedRevision` moves, so a reader
 *   never sees a half-written revision.
 * - Privacy: definitions, revision records and bindings are sealed with the workspace vault; rows are sealed with a
 *   per-dataset data key (random, itself sealed by the vault) so the dataset worker can read and write rows without the
 *   vault key. A row's key is stored only as an HMAC.
 * - Bounds: DATASET_LIMITS (rows, cells, file size); row versions outside the newest 30 revisions and pinned revisions
 *   are compacted; originals are kept for revision 1, the newest 20 revisions, held and pinned revisions, within 1 GiB
 *   in all; an older original is let go first and its revision says so (`originalKept`). Events: the newest 2,000.
 * - Recovery: everything lives in the workspace database, which the Drive snapshot backs up table by table.
 * - Memory: each dataset has one Unified Memory record (datasetMemory.ts); rows stay here, never in Memory.
 * One writer: only the server's main connection writes these tables; the worker opens the file read-only.
 */

const failure = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const compress = promisify(brotliCompress), decompress = promisify(brotliDecompress);
const KEPT_ROW_REVISIONS = 30;

type Sealed = { ciphertext: string; iv: string; tag: string };
const seal = (value: unknown, scope: string) => JSON.stringify(encryptLocalSecret(JSON.stringify(value), scope));
const unseal = <T>(text: string, scope: string): T => JSON.parse(decryptLocalSecret(JSON.parse(text) as Sealed, scope)) as T;

const ready = new WeakSet<Database.Database>();
function ensureTables(db: Database.Database) {
  if (ready.has(db)) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS live_datasets(id TEXT PRIMARY KEY,status TEXT NOT NULL,updated_at TEXT NOT NULL,definition_sealed TEXT NOT NULL,data_key BLOB NOT NULL,data_key_iv BLOB NOT NULL,data_key_tag BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS live_dataset_revisions(dataset_id TEXT NOT NULL,revision INTEGER NOT NULL,status TEXT NOT NULL,sha256 TEXT NOT NULL,received_at TEXT NOT NULL,record_sealed TEXT NOT NULL,PRIMARY KEY(dataset_id,revision));
    CREATE TABLE IF NOT EXISTS live_dataset_rows(id INTEGER PRIMARY KEY,dataset_id TEXT NOT NULL,key_hash BLOB NOT NULL,valid_from INTEGER NOT NULL,valid_to INTEGER,cipher BLOB NOT NULL,iv BLOB NOT NULL,tag BLOB NOT NULL);
    CREATE INDEX IF NOT EXISTS live_dataset_rows_by_dataset ON live_dataset_rows(dataset_id,id);
    CREATE INDEX IF NOT EXISTS live_dataset_rows_by_key ON live_dataset_rows(dataset_id,key_hash,valid_from);
    CREATE TABLE IF NOT EXISTS live_dataset_bindings(id TEXT PRIMARY KEY,dataset_id TEXT NOT NULL,feature TEXT NOT NULL,consumer_id TEXT NOT NULL,created_at TEXT NOT NULL,binding_sealed TEXT NOT NULL,UNIQUE(dataset_id,feature,consumer_id));
    CREATE TABLE IF NOT EXISTS live_dataset_events(seq INTEGER PRIMARY KEY AUTOINCREMENT,dataset_id TEXT NOT NULL,kind TEXT NOT NULL,revision INTEGER,payload TEXT NOT NULL,at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS live_dataset_memory(dataset_id TEXT PRIMARY KEY,source_id TEXT NOT NULL,object_id TEXT,revision INTEGER NOT NULL,source_revision INTEGER NOT NULL,written_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS live_dataset_graph(dataset_id TEXT PRIMARY KEY,record_sealed TEXT NOT NULL,written_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS live_dataset_originals(sha256 TEXT PRIMARY KEY,bytes INTEGER NOT NULL,stored_bytes INTEGER NOT NULL,codec TEXT NOT NULL,created_at TEXT NOT NULL,metadata_sealed TEXT NOT NULL,cipher BLOB NOT NULL,iv BLOB NOT NULL,tag BLOB NOT NULL);
  `);
  ready.add(db);
}

export type StoredOriginal = { sha256: string; name: string; mediaType: string; bytes: number; createdAt: string };
export type PlannedRow = { keyHash: Buffer; cipher: Buffer; iv: Buffer; tag: Buffer };

/** A dataset with its own latitude and longitude columns has a point on each row. */
const hasPoint = (dataset: Pick<LiveDataset, 'columns'>) => ['latitude', 'longitude'].every(role => dataset.columns.some(column => column.role === role && column.missingSince === undefined));
/** A places list gives points while it is active, accepted and still has its latitude and longitude. */
const placesGivePoints = (list: LiveDataset | undefined) => Boolean(list && list.status !== 'withdrawn' && list.acceptedRevision > 0 && hasPoint(list));

export class LiveDatasetStore {
  private readonly db = getWorkspaceDb();
  private readonly keys = new Map<string, Buffer>();
  private readonly listeners = new Set<(event: DatasetEvent) => void>();
  constructor() { ensureTables(this.db); }

  get databasePath() { return this.db.name; }

  // ---------- definitions ----------

  list(): DatasetSummary[] {
    const rows = this.db.prepare('SELECT id,definition_sealed FROM live_datasets ORDER BY updated_at DESC LIMIT 500').all() as Array<{ id: string; definition_sealed: string }>;
    const held = new Map((this.db.prepare("SELECT dataset_id,COUNT(*) AS n FROM live_dataset_revisions WHERE status='held' GROUP BY dataset_id").all() as Array<{ dataset_id: string; n: number }>).map(row => [row.dataset_id, row.n]));
    const bindings = new Map((this.db.prepare('SELECT dataset_id,COUNT(*) AS n FROM live_dataset_bindings GROUP BY dataset_id').all() as Array<{ dataset_id: string; n: number }>).map(row => [row.dataset_id, row.n]));
    const datasets = rows.map(row => unseal<LiveDataset>(row.definition_sealed, `${row.id}:definition`));
    const byId = new Map(datasets.map(dataset => [dataset.id, dataset]));
    const placedBy = (dataset: LiveDataset) => placesGivePoints(dataset.places && byId.get(dataset.places.from));
    return datasets.map(dataset => {
      const accepted = dataset.acceptedRevision ? this.revision(dataset.id, dataset.acceptedRevision) : undefined;
      return {
        id: dataset.id, name: dataset.name, status: dataset.status, latestRevision: dataset.latestRevision, acceptedRevision: dataset.acceptedRevision,
        template: dataset.template, updatedAt: dataset.updatedAt, transaction: dataset.transaction, source: dataset.source.kind,
        rows: accepted?.rows ?? 0, columns: dataset.columns.length, held: held.get(dataset.id) ?? 0, stale: isStale(dataset),
        lastError: dataset.sourceState.lastError, bindings: bindings.get(dataset.id) ?? 0,
        mapReady: hasPoint(dataset) || placedBy(dataset), hasPoint: hasPoint(dataset),
      };
    });
  }

  /** The live datasets that follow tables of one Sheet (not withdrawn), each with its latest version and its uses. */
  sheetLinks(document: string): SheetDatasetLink[] {
    const rows = this.db.prepare("SELECT id,definition_sealed FROM live_datasets WHERE status<>'withdrawn' ORDER BY updated_at DESC LIMIT 500").all() as Array<{ id: string; definition_sealed: string }>;
    return rows.map(row => unseal<LiveDataset>(row.definition_sealed, `${row.id}:definition`))
      .flatMap(dataset => (dataset.source.kind === 'sheet' && dataset.source.document === document ? [this.sheetLink(dataset, dataset.source.table)] : []));
  }

  private sheetLink(dataset: LiveDataset, table: string): SheetDatasetLink {
    const latest = dataset.latestRevision ? this.revision(dataset.id, dataset.latestRevision) : undefined;
    const accepted = dataset.acceptedRevision ? this.revision(dataset.id, dataset.acceptedRevision) : undefined;
    const held = (this.db.prepare("SELECT COUNT(*) AS n FROM live_dataset_revisions WHERE dataset_id=? AND status='held'").get(dataset.id) as { n: number }).n;
    const count = (result: DatasetCheckResult['result']) => latest?.checks.filter(check => check.result === result).length ?? 0;
    return {
      table,
      dataset: {
        id: dataset.id, name: dataset.name, status: dataset.status, latestRevision: dataset.latestRevision, acceptedRevision: dataset.acceptedRevision, key: dataset.key, columns: dataset.columns,
        keyNames: dataset.key.map(id => dataset.columns.find(column => column.id === id)?.name ?? id), held, rows: accepted?.rows ?? 0,
        grants: dataset.grants, ...(dataset.places ? { places: dataset.places } : {}), mapReady: hasPoint(dataset) || placesGivePoints(dataset.places && this.find(dataset.places.from)),
      },
      ...(latest ? { latest: {
        revision: latest.revision, status: latest.status, sha256: latest.sha256, rows: latest.rows, added: latest.diff.added, removed: latest.diff.removed, changed: latest.diff.changed,
        passed: count('pass'), warned: count('warn'), failed: count('fail'), heldReasons: latest.heldReasons, receivedAt: latest.receivedAt,
      } } : {}),
      uses: this.bindings(dataset.id).map(binding => ({ id: binding.id, feature: binding.consumer.feature, consumer: binding.consumer.id, label: binding.consumer.label, mode: binding.mode, ...(binding.pinnedRevision ? { pinnedRevision: binding.pinnedRevision } : {}) })),
    };
  }

  /** A dataset, or undefined when it is not on this device. */
  private find(id: string): LiveDataset | undefined { try { return this.get(id); } catch { return undefined; } }

  get(id: string): LiveDataset {
    if (!isDatasetId(id)) throw failure('Unknown dataset.', 404);
    const row = this.db.prepare('SELECT definition_sealed FROM live_datasets WHERE id=?').get(id) as { definition_sealed: string } | undefined;
    if (!row) throw failure('Unknown dataset.', 404);
    return unseal<LiveDataset>(row.definition_sealed, `${id}:definition`);
  }

  create(definition: Omit<LiveDataset, 'id' | 'contract' | 'createdAt' | 'updatedAt' | 'latestRevision' | 'acceptedRevision' | 'schemaVersion' | 'status' | 'sourceState'>): LiveDataset {
    const count = (this.db.prepare('SELECT COUNT(*) AS n FROM live_datasets').get() as { n: number }).n;
    if (count >= 500) throw failure('God\'s Eye holds at most 500 live datasets. Withdraw one you no longer use.', 409);
    const now = new Date().toISOString();
    const dataset: LiveDataset = { ...definition, contract: LIVE_DATASET_CONTRACT, id: `ds_${crypto.randomUUID()}`, schemaVersion: 1, status: 'active', latestRevision: 0, acceptedRevision: 0, sourceState: {}, createdAt: now, updatedAt: now };
    const key = crypto.randomBytes(32);
    const sealedKey = encryptLocalBytes(key, `${dataset.id}:data-key`);
    this.db.prepare('INSERT INTO live_datasets VALUES(?,?,?,?,?,?,?)').run(dataset.id, dataset.status, now, seal(dataset, `${dataset.id}:definition`), sealedKey.ciphertext, sealedKey.iv, sealedKey.tag);
    this.keys.set(dataset.id, key);
    return dataset;
  }

  save(dataset: LiveDataset): LiveDataset {
    const next = { ...dataset, updatedAt: new Date().toISOString() };
    const result = this.db.prepare('UPDATE live_datasets SET status=?,updated_at=?,definition_sealed=? WHERE id=?').run(next.status, next.updatedAt, seal(next, `${next.id}:definition`), next.id);
    if (!result.changes) throw failure('Unknown dataset.', 404);
    return next;
  }

  /** The dataset's row key (unsealed once, kept in memory while the server runs). */
  dataKey(id: string): Buffer {
    const cached = this.keys.get(id);
    if (cached) return cached;
    const row = this.db.prepare('SELECT data_key,data_key_iv,data_key_tag FROM live_datasets WHERE id=?').get(id) as { data_key: Buffer; data_key_iv: Buffer; data_key_tag: Buffer } | undefined;
    if (!row) throw failure('Unknown dataset.', 404);
    const key = decryptLocalBytes({ ciphertext: row.data_key, iv: row.data_key_iv, tag: row.data_key_tag }, `${id}:data-key`);
    if (this.keys.size >= 64) this.keys.delete(this.keys.keys().next().value!);
    this.keys.set(id, key);
    return key;
  }

  // ---------- revisions ----------

  revision(id: string, revision: number): DatasetRevision | undefined {
    const row = this.db.prepare('SELECT record_sealed,sha256 FROM live_dataset_revisions WHERE dataset_id=? AND revision=?').get(id, revision) as { record_sealed: string; sha256: string } | undefined;
    return row ? this.revisionRecord(id, row) : undefined;
  }

  revisions(id: string, limit = 50, before?: number): DatasetRevision[] {
    const rows = this.db.prepare('SELECT record_sealed,sha256 FROM live_dataset_revisions WHERE dataset_id=? AND revision<? ORDER BY revision DESC LIMIT ?').all(id, before ?? Number.MAX_SAFE_INTEGER, Math.min(Math.max(1, limit), 200)) as Array<{ record_sealed: string; sha256: string }>;
    return rows.map(row => this.revisionRecord(id, row));
  }

  private revisionRecord(id: string, row: { record_sealed: string; sha256: string }): DatasetRevision {
    const record = unseal<DatasetRevision>(row.record_sealed, `${id}:revision`);
    record.originalKept = Boolean(this.db.prepare('SELECT 1 FROM live_dataset_originals WHERE sha256=?').get(row.sha256));
    return record;
  }

  putRevision(record: DatasetRevision) {
    this.db.prepare('INSERT INTO live_dataset_revisions VALUES(?,?,?,?,?,?) ON CONFLICT(dataset_id,revision) DO UPDATE SET status=excluded.status,record_sealed=excluded.record_sealed')
      .run(record.datasetId, record.revision, record.status, record.sha256, record.receivedAt, seal(record, `${record.datasetId}:revision`));
  }

  heldRevisions(id: string): DatasetRevision[] {
    return (this.db.prepare("SELECT record_sealed,sha256 FROM live_dataset_revisions WHERE dataset_id=? AND status='held' ORDER BY revision").all(id) as Array<{ record_sealed: string; sha256: string }>).map(row => this.revisionRecord(id, row));
  }

  /** Revisions left in 'writing' by a stopped server: their row versions are removed and the revision is marked rejected. */
  recoverInterrupted(): Array<{ datasetId: string; revision: number }> {
    const stuck = this.db.prepare("SELECT dataset_id AS datasetId,revision FROM live_dataset_revisions WHERE status='writing'").all() as Array<{ datasetId: string; revision: number }>;
    for (const { datasetId, revision } of stuck) {
      this.db.transaction(() => {
        this.undoRows(datasetId, revision);
        const record = this.revision(datasetId, revision);
        if (record) this.putRevision({ ...record, status: 'rejected', decidedAt: new Date().toISOString(), note: 'Stopped while saving (the app closed). Nothing from it was kept; the next check reads the source again.' });
      })();
    }
    return stuck;
  }

  undoRows(datasetId: string, revision: number) {
    this.db.prepare('DELETE FROM live_dataset_rows WHERE dataset_id=? AND valid_from=?').run(datasetId, revision);
    this.db.prepare('UPDATE live_dataset_rows SET valid_to=NULL WHERE dataset_id=? AND valid_to=?').run(datasetId, revision);
  }

  /** Writes one slice of a revision's row plan. New versions start at `revision`; closed versions end there. Neither is
   * visible to readers of the accepted revision until `acceptedRevision` moves. */
  writeRows(datasetId: string, revision: number, open: readonly PlannedRow[], close: readonly number[]) {
    const insert = this.db.prepare('INSERT INTO live_dataset_rows(dataset_id,key_hash,valid_from,valid_to,cipher,iv,tag) VALUES(?,?,?,NULL,?,?,?)');
    const end = this.db.prepare('UPDATE live_dataset_rows SET valid_to=? WHERE id=? AND dataset_id=? AND valid_to IS NULL');
    this.db.transaction(() => {
      for (const row of open) insert.run(datasetId, row.keyHash, revision, row.cipher, row.iv, row.tag);
      for (const id of close) end.run(revision, id, datasetId);
    })();
  }

  // ---------- rows ----------

  rowsPage(id: string, revision: number, offset: number, limit: number): DatasetRowsPage {
    const dataset = this.get(id);
    const record = this.revision(id, revision);
    if (!record || record.status !== 'accepted') throw failure('That revision has no accepted rows.', 404);
    const size = Math.min(Math.max(1, limit), DATASET_LIMITS.pageRows);
    const rows = this.db.prepare('SELECT valid_from,cipher,iv,tag FROM live_dataset_rows WHERE dataset_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>?) ORDER BY id LIMIT ? OFFSET ?')
      .all(id, revision, revision, size, Math.max(0, offset)) as Array<{ valid_from: number; cipher: Buffer; iv: Buffer; tag: Buffer }>;
    if (!rows.length && offset === 0 && record.rows > 0) throw failure('The rows of that revision are no longer kept (only the newest 30 revisions and pinned ones are).', 410);
    const key = this.dataKey(id);
    return {
      datasetId: id, revision, total: record.rows, offset, columns: dataset.columns,
      rows: rows.map(row => { const opened = openRow(key, id, row); return { key: opened.key, values: rowFromText(opened.text, dataset.columns), since: row.valid_from } satisfies DatasetRow; }),
    };
  }

  /** One slice of a revision's rows in key order, after the row with SQLite id `after` (keyset paging, so a full read stays
   * linear). The view reader calls it slice by slice and yields between slices. */
  rowSlice(id: string, revision: number, after: number, size: number): { rows: DatasetRow[]; last: number | null } {
    const dataset = this.get(id);
    const record = this.revision(id, revision);
    if (!record || record.status !== 'accepted') throw failure('That revision has no accepted rows.', 404);
    const rows = this.db.prepare('SELECT id,valid_from,cipher,iv,tag FROM live_dataset_rows WHERE dataset_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>?) AND id>? ORDER BY id LIMIT ?')
      .all(id, revision, revision, after, Math.min(Math.max(1, size), 5_000)) as Array<{ id: number; valid_from: number; cipher: Buffer; iv: Buffer; tag: Buffer }>;
    if (!rows.length && after === 0 && record.rows > 0) throw failure('The rows of that revision are no longer kept (only the newest 30 revisions and pinned ones are).', 410);
    const key = this.dataKey(id);
    return {
      rows: rows.map(row => { const opened = openRow(key, id, row); return { key: opened.key, values: rowFromText(opened.text, dataset.columns), since: row.valid_from } satisfies DatasetRow; }),
      last: rows.length ? rows[rows.length - 1].id : null,
    };
  }

  /** The dataset whose Memory record has this canonical ID (a report block may name either). */
  datasetForRecord(objectId: string): string | undefined {
    return this.list().find(dataset => this.memoryLink(dataset.id)?.objectId === objectId)?.id;
  }

  // ---------- bindings ----------

  bindings(datasetId?: string): DatasetBinding[] {
    const rows = (datasetId ? this.db.prepare('SELECT id,dataset_id,binding_sealed FROM live_dataset_bindings WHERE dataset_id=? ORDER BY created_at').all(datasetId) : this.db.prepare('SELECT id,dataset_id,binding_sealed FROM live_dataset_bindings ORDER BY created_at LIMIT 2000').all()) as Array<{ id: string; dataset_id: string; binding_sealed: string }>;
    return rows.map(row => unseal<DatasetBinding>(row.binding_sealed, `${row.dataset_id}:binding`));
  }

  bind(datasetId: string, input: DatasetBindingInput): DatasetBinding {
    const dataset = this.get(datasetId);
    if (dataset.status === 'withdrawn') throw failure('This dataset was withdrawn.', 409);
    if (input.mode === 'pinned' && (!input.pinnedRevision || input.pinnedRevision > dataset.acceptedRevision || this.revision(datasetId, input.pinnedRevision)?.status === 'held')) throw failure('Pin an accepted revision.', 409);
    for (const column of input.columns ?? []) if (!dataset.columns.some(entry => entry.id === column)) throw failure('A bound column is not in this dataset.', 400);
    const existing = this.db.prepare('SELECT id,created_at FROM live_dataset_bindings WHERE dataset_id=? AND feature=? AND consumer_id=?').get(datasetId, input.consumer.feature, input.consumer.id) as { id: string; created_at: string } | undefined;
    if (!existing && (this.db.prepare('SELECT COUNT(*) AS n FROM live_dataset_bindings WHERE dataset_id=?').get(datasetId) as { n: number }).n >= DATASET_LIMITS.bindings) throw failure(`A dataset can be used in at most ${DATASET_LIMITS.bindings} places.`, 409);
    const binding: DatasetBinding = { ...input, id: existing?.id ?? crypto.randomUUID(), datasetId, createdAt: existing?.created_at ?? new Date().toISOString() };
    this.db.prepare('INSERT INTO live_dataset_bindings VALUES(?,?,?,?,?,?) ON CONFLICT(dataset_id,feature,consumer_id) DO UPDATE SET binding_sealed=excluded.binding_sealed')
      .run(binding.id, datasetId, input.consumer.feature, input.consumer.id, binding.createdAt, seal(binding, `${datasetId}:binding`));
    return binding;
  }

  unbind(datasetId: string, bindingId: string) {
    return this.db.prepare('DELETE FROM live_dataset_bindings WHERE dataset_id=? AND id=?').run(datasetId, bindingId).changes > 0;
  }

  // ---------- events ----------

  emit(kind: DatasetEventKind, datasetId: string, detail: Pick<DatasetEvent, 'revision' | 'diff' | 'message'> = {}): DatasetEvent {
    const at = new Date().toISOString();
    const payload = JSON.stringify({ diff: detail.diff, message: detail.message });
    const result = this.db.prepare('INSERT INTO live_dataset_events(dataset_id,kind,revision,payload,at) VALUES(?,?,?,?,?)').run(datasetId, kind, detail.revision ?? null, payload, at);
    const seq = Number(result.lastInsertRowid);
    if (seq % 100 === 0) this.db.prepare('DELETE FROM live_dataset_events WHERE seq<=?').run(seq - DATASET_LIMITS.events);
    const event: DatasetEvent = { seq, kind, datasetId, ...detail, at };
    for (const listener of this.listeners) { try { listener(event); } catch { /* a listener only queues */ } }
    return event;
  }

  eventsAfter(seq: number, limit = 500): DatasetEvent[] {
    const rows = this.db.prepare('SELECT seq,dataset_id,kind,revision,payload,at FROM live_dataset_events WHERE seq>? ORDER BY seq LIMIT ?').all(Math.max(0, seq), limit) as Array<{ seq: number; dataset_id: string; kind: DatasetEventKind; revision: number | null; payload: string; at: string }>;
    return rows.map(row => ({ seq: row.seq, kind: row.kind, datasetId: row.dataset_id, ...(row.revision !== null ? { revision: row.revision } : {}), ...JSON.parse(row.payload) as Pick<DatasetEvent, 'diff' | 'message'>, at: row.at }));
  }

  latestEventSeq(): number {
    return (this.db.prepare('SELECT COALESCE(MAX(seq),0) AS seq FROM live_dataset_events').get() as { seq: number }).seq;
  }

  /** Listeners run during the write that emitted; they must only queue. */
  subscribe(listener: (event: DatasetEvent) => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }

  // ---------- originals ----------

  async retainOriginal(bytes: Buffer, name: string, mediaType: string): Promise<StoredOriginal> {
    if (!bytes.length || bytes.length > DATASET_LIMITS.fileBytes) throw failure(`Choose a file up to ${DATASET_LIMITS.fileBytes / 1048576} MB.`, 413);
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    const known = this.originalInfo(sha256);
    if (known) return known;
    const packed = await compress(bytes, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5, [zlibConstants.BROTLI_PARAM_SIZE_HINT]: bytes.length } });
    const info: StoredOriginal = { sha256, name: name.replace(/[\u0000-\u001f\u007f/\\]/g, '_').slice(0, 240) || 'dataset', mediaType: mediaType.slice(0, 120) || 'application/octet-stream', bytes: bytes.length, createdAt: new Date().toISOString() };
    const sealed = encryptLocalBytes(packed, `${sha256}:dataset-original`);
    this.db.prepare('INSERT OR IGNORE INTO live_dataset_originals VALUES(?,?,?,?,?,?,?,?,?)').run(sha256, bytes.length, sealed.ciphertext.length, 'br', info.createdAt, seal(info, `${sha256}:dataset-original-info`), sealed.ciphertext, sealed.iv, sealed.tag);
    this.pruneOriginals();
    return info;
  }

  originalInfo(sha256: string): StoredOriginal | undefined {
    const row = this.db.prepare('SELECT metadata_sealed FROM live_dataset_originals WHERE sha256=?').get(sha256) as { metadata_sealed: string } | undefined;
    return row ? unseal<StoredOriginal>(row.metadata_sealed, `${sha256}:dataset-original-info`) : undefined;
  }

  async original(sha256: string): Promise<{ info: StoredOriginal; bytes: Buffer }> {
    const row = this.db.prepare('SELECT metadata_sealed,cipher,iv,tag FROM live_dataset_originals WHERE sha256=?').get(sha256) as { metadata_sealed: string; cipher: Buffer; iv: Buffer; tag: Buffer } | undefined;
    if (!row) throw failure('That original file is no longer kept.', 410);
    const info = unseal<StoredOriginal>(row.metadata_sealed, `${sha256}:dataset-original-info`);
    const bytes = await decompress(decryptLocalBytes({ ciphertext: row.cipher, iv: row.iv, tag: row.tag }, `${sha256}:dataset-original`), { maxOutputLength: DATASET_LIMITS.fileBytes });
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== sha256) throw failure('A kept original no longer matches its checksum.', 500);
    return { info, bytes };
  }

  /** Originals still needed: revision 1, the newest 20 revisions, held, writing and pinned revisions of every dataset,
   * and staged files from the last 24 hours. */
  private protectedOriginals(): Set<string> {
    const keep = new Set<string>();
    const rows = this.db.prepare(`SELECT r.sha256 FROM live_dataset_revisions r JOIN (SELECT dataset_id,MAX(revision) AS top FROM live_dataset_revisions GROUP BY dataset_id) t ON t.dataset_id=r.dataset_id
      WHERE r.revision=1 OR r.revision>t.top-? OR r.status IN ('held','writing')`).all(DATASET_LIMITS.keptOriginals) as Array<{ sha256: string }>;
    for (const row of rows) keep.add(row.sha256);
    for (const binding of this.bindings()) {
      if (binding.mode !== 'pinned' || !binding.pinnedRevision) continue;
      const pinned = this.db.prepare('SELECT sha256 FROM live_dataset_revisions WHERE dataset_id=? AND revision=?').get(binding.datasetId, binding.pinnedRevision) as { sha256: string } | undefined;
      if (pinned) keep.add(pinned.sha256);
    }
    const stagedSince = new Date(Date.now() - DATASET_LIMITS.stagedHours * 3600000).toISOString();
    for (const row of this.db.prepare('SELECT o.sha256 FROM live_dataset_originals o WHERE o.created_at>? AND NOT EXISTS (SELECT 1 FROM live_dataset_revisions r WHERE r.sha256=o.sha256)').all(stagedSince) as Array<{ sha256: string }>) keep.add(row.sha256);
    return keep;
  }

  /** Lets go of originals no revision needs: unused staged files after 24 hours, then the oldest unprotected ones while
   * the total is over 1 GiB. Returns how many were let go. */
  pruneOriginals(): number {
    const keep = this.protectedOriginals();
    const all = this.db.prepare('SELECT sha256,stored_bytes,created_at,EXISTS(SELECT 1 FROM live_dataset_revisions r WHERE r.sha256=o.sha256) AS used FROM live_dataset_originals o ORDER BY created_at').all() as Array<{ sha256: string; stored_bytes: number; created_at: string; used: number }>;
    let total = all.reduce((sum, row) => sum + row.stored_bytes, 0), removed = 0;
    const drop = this.db.prepare('DELETE FROM live_dataset_originals WHERE sha256=?');
    for (const row of all) {
      if (keep.has(row.sha256)) continue;
      if (row.used && total <= DATASET_LIMITS.originalsBytes) continue;
      drop.run(row.sha256); total -= row.stored_bytes; removed++;
    }
    return removed;
  }

  originalsUsage() {
    return this.db.prepare('SELECT COUNT(*) AS count,COALESCE(SUM(bytes),0) AS bytes,COALESCE(SUM(stored_bytes),0) AS storedBytes FROM live_dataset_originals').get() as { count: number; bytes: number; storedBytes: number };
  }

  // ---------- Unified Memory link ----------

  memoryLink(id: string): { sourceId: string; objectId?: string; revision: number; sourceRevision: number; writtenAt: string } | undefined {
    const row = this.db.prepare('SELECT source_id,object_id,revision,source_revision,written_at FROM live_dataset_memory WHERE dataset_id=?').get(id) as { source_id: string; object_id: string | null; revision: number; source_revision: number; written_at: string } | undefined;
    return row ? { sourceId: row.source_id, ...(row.object_id ? { objectId: row.object_id } : {}), revision: row.revision, sourceRevision: row.source_revision, writtenAt: row.written_at } : undefined;
  }

  setMemoryLink(id: string, link: { sourceId: string; objectId?: string; revision: number; sourceRevision: number }) {
    this.db.prepare('INSERT INTO live_dataset_memory VALUES(?,?,?,?,?,?) ON CONFLICT(dataset_id) DO UPDATE SET source_id=excluded.source_id,object_id=COALESCE(excluded.object_id,object_id),revision=excluded.revision,source_revision=excluded.source_revision,written_at=excluded.written_at')
      .run(id, link.sourceId, link.objectId ?? null, link.revision, link.sourceRevision, new Date().toISOString());
  }

  /** What the dataset's Neural Map graph wrote to Memory (datasetGraphMemory.ts): sealed, because it holds node values. */
  graphRecord(id: string): DatasetGraphRecord | undefined {
    const row = this.db.prepare('SELECT record_sealed FROM live_dataset_graph WHERE dataset_id=?').get(id) as { record_sealed: string } | undefined;
    return row ? unseal<DatasetGraphRecord>(row.record_sealed, `${id}:graph`) : undefined;
  }

  setGraphRecord(id: string, record: DatasetGraphRecord) {
    this.db.prepare('INSERT INTO live_dataset_graph VALUES(?,?,?) ON CONFLICT(dataset_id) DO UPDATE SET record_sealed=excluded.record_sealed,written_at=excluded.written_at')
      .run(id, seal(record, `${id}:graph`), new Date().toISOString());
  }

  clearGraphRecord(id: string) { this.db.prepare('DELETE FROM live_dataset_graph WHERE dataset_id=?').run(id); }

  // ---------- upkeep ----------

  /** Removes row versions no kept revision can see: those that ended at or before the oldest of the newest 30 revisions
   * and cover no pinned revision. Returns the number removed. Runs in slices from upkeep. */
  compactRows(datasetId: string, limit = 5000): number {
    const dataset = this.get(datasetId);
    const floor = dataset.latestRevision - KEPT_ROW_REVISIONS + 1;
    if (floor <= 1) return 0;
    const pinned = this.bindings(datasetId).filter(binding => binding.mode === 'pinned' && binding.pinnedRevision).map(binding => binding.pinnedRevision!);
    const candidates = this.db.prepare('SELECT id,valid_from,valid_to FROM live_dataset_rows WHERE dataset_id=? AND valid_to IS NOT NULL AND valid_to<=? LIMIT ?').all(datasetId, floor, limit) as Array<{ id: number; valid_from: number; valid_to: number }>;
    const drop = this.db.prepare('DELETE FROM live_dataset_rows WHERE id=?');
    let removed = 0;
    this.db.transaction(() => {
      for (const row of candidates) {
        if (pinned.some(revision => row.valid_from <= revision && revision < row.valid_to)) continue;
        drop.run(row.id); removed++;
      }
    })();
    return removed;
  }

  withdraw(id: string): LiveDataset {
    const dataset = this.get(id);
    return this.save({ ...dataset, status: 'withdrawn' });
  }
}

export function isStale(dataset: LiveDataset, now = Date.now()): boolean {
  if (!dataset.cadence || dataset.status !== 'active') return false;
  const last = dataset.sourceState.lastChangedAt ?? dataset.createdAt;
  return now - Date.parse(last) > dataset.cadence.staleAfterHours * 3600000;
}

let shared: LiveDatasetStore | null = null;
/** The server's one store (lazy, so tests set their database path before the first use). */
export function liveDatasets(): LiveDatasetStore { return (shared ??= new LiveDatasetStore()); }
export function resetLiveDatasetsForTests() { shared = null; }
