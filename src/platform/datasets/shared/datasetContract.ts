import { z } from 'zod';

/**
 * Live datasets (F-407 Phase A, 7 Dec 2026). A table that keeps updating (a workbook in a watched folder, a file at a web
 * address, a new version uploaded by hand) keeps one identity for its whole life. Each refresh that passes its checks is
 * a numbered revision. Rows are matched across revisions only by the declared key, never by position; a blank or
 * repeated key is counted and shown, never paired by guess. A change that would silently move a consumer's numbers (a
 * bound column removed or renamed, the key or a unit changed, a large row drop) is held until the operator accepts or
 * rejects it. Consumers bind to the latest accepted revision or to a pinned one.
 *
 * Names: `TypedDataset` (Analytics calculations) and `LayerDataset` (World Map `world-layer/v1`) are different
 * contracts; this one is `LiveDataset`.
 */
export {
  LIVE_DATASET_CONTRACT, DATASET_LIMITS, DATASET_ID_PATTERN, COLUMN_ID_PATTERN, DATASET_FORMATS, COLUMN_TYPES, COLUMN_ROLES, PLACE_MATCHES,
  ENTITY_KINDS, ENTITY_SCHEMES, DATASET_TRANSACTIONS, DATASET_CONSUMERS, isDatasetId, columnMeaningLabel, PLACE_MATCH_LABELS, ENTITY_KIND_LABELS,
} from './datasetVocabulary';
export type { DatasetFormat, ColumnType, ColumnRole, PlaceMatch, EntityKind, EntityScheme, DatasetTransaction, DatasetCell } from './datasetVocabulary';
import {
  COLUMN_ID_PATTERN, COLUMN_ROLES, COLUMN_TYPES, DATASET_CONSUMERS, DATASET_FORMATS, DATASET_ID_PATTERN, DATASET_LIMITS, DATASET_TRANSACTIONS, ENTITY_KINDS, ENTITY_SCHEMES,
  LIVE_DATASET_CONTRACT, PLACE_MATCHES, type ColumnType, type DatasetCell, type DatasetTransaction,
} from './datasetVocabulary';
import type { DatasetPlaces } from './datasetPlaces';
export type { DatasetPlaces } from './datasetPlaces';

const columnId = z.string().regex(COLUMN_ID_PATTERN);
const shortText = (max: number) => z.string().trim().min(1).max(max);
/** Places from another dataset (B2): the list's ID, this dataset's code column and the list's code column. */
export const datasetPlacesSchema = z.object({ from: z.string().regex(DATASET_ID_PATTERN), column: columnId, key: columnId }).strict();

export const datasetColumnSchema = z.object({
  id: columnId,
  name: shortText(120),
  /** The header text in the original. A rename in the source is a schema change, never a silent re-mapping. */
  sourceHeader: z.string().max(200),
  type: z.enum(COLUMN_TYPES),
  role: z.enum(COLUMN_ROLES),
  /** UCUM code or ISO 4217 currency, only when the source or the operator states it; never inferred by a model. */
  unit: z.string().trim().min(1).max(40).optional(),
  direction: z.enum(['up-good', 'up-bad', 'neutral']).optional(),
  place: z.object({ match: z.enum(PLACE_MATCHES) }).strict().optional(),
  entity: z.object({ kind: z.enum(ENTITY_KINDS), scheme: z.enum(ENTITY_SCHEMES) }).strict().optional(),
  /** False while the meaning is only the app's suggestion. */
  confirmed: z.boolean(),
  /** Set when the header is not in the latest accepted file; the column's history stays. */
  missingSince: z.number().int().min(1).optional(),
}).strict();
export type DatasetColumn = z.infer<typeof datasetColumnSchema>;

/** Which columns become Neural Map nodes (a Thing or a Place column, with an optional column for the node's name), which
 * pairs of those columns make a link and its words, and which number columns travel to each node from its latest row
 * (plan section 12). Identity comes from the column's meaning, never from the name column. */
/** A node or link column: the dataset's own column, or its places list's column as `p.` plus its ID (B2b). */
const graphRef = z.string().regex(new RegExp(`^(p\\.)?${COLUMN_ID_PATTERN.source.slice(1)}`));
export const datasetGraphSchema = z.object({
  nodes: z.array(z.object({ column: graphRef, label: graphRef.optional() }).strict()).min(1).max(DATASET_LIMITS.graphNodeColumns),
  links: z.array(z.object({ from: graphRef, to: graphRef, label: shortText(60) }).strict()).max(DATASET_LIMITS.graphLinks),
  numbers: z.array(columnId).max(DATASET_LIMITS.graphNumbers),
}).strict();
export type DatasetGraph = z.infer<typeof datasetGraphSchema>;

const severity = z.enum(['warn', 'hold']);
const checkId = z.string().regex(/^k[1-9]\d{0,2}$/);
export const datasetCheckSchema = z.discriminatedUnion('kind', [
  z.object({ id: checkId, kind: z.literal('required-columns'), columns: z.array(columnId).min(1).max(DATASET_LIMITS.columns), severity }).strict(),
  z.object({ id: checkId, kind: z.literal('range'), column: columnId, min: z.number().finite().optional(), max: z.number().finite().optional(), severity }).strict(),
  z.object({ id: checkId, kind: z.literal('allowed-values'), column: columnId, values: z.array(z.string().max(200)).min(1).max(500), severity }).strict(),
  z.object({ id: checkId, kind: z.literal('not-blank'), column: columnId, severity }).strict(),
  z.object({ id: checkId, kind: z.literal('not-future'), column: columnId, toleranceHours: z.number().min(0).max(24 * 31), severity }).strict(),
  z.object({ id: checkId, kind: z.literal('row-drop'), maxDropPercent: z.number().min(0).max(100), severity }).strict(),
  z.object({ id: checkId, kind: z.literal('compare'), left: columnId, op: z.enum(['<', '<=', '=', '>=', '>']), right: columnId, severity }).strict(),
]);
export type DatasetCheck = z.infer<typeof datasetCheckSchema>;
export type DatasetCheckResult = { check: string; label: string; result: 'pass' | 'warn' | 'fail'; severity: 'warn' | 'hold'; detail: string; failingRows: number };

export const datasetReadSchema = z.object({
  format: z.enum(DATASET_FORMATS),
  /** Workbook sheet; the first sheet with cells when absent. */
  sheet: z.string().max(31).optional(),
  /** 1-based row that holds the field names. */
  headerRow: z.number().int().min(1).max(1000),
}).strict();
export type DatasetRead = z.infer<typeof datasetReadSchema>;

/** The IDs a Sheet document can have (the sheet file routes use the same rule). */
export const SHEET_DOCUMENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;

export const datasetSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('upload') }).strict(),
  /** A local file, including one inside a OneDrive, Google Drive for desktop or Dropbox folder. */
  z.object({ kind: z.literal('file'), path: z.string().min(1).max(1024) }).strict(),
  /** A CSV, TSV, JSON or XLSX address read on a schedule with ETag/Last-Modified; never faster than every 15 minutes. */
  z.object({ kind: z.literal('url'), url: z.string().url().max(2048).refine(value => /^https?:\/\//i.test(value), 'Only http and https addresses.'), everyMinutes: z.number().int().min(15).max(7 * 24 * 60) }).strict(),
  /** A filer's SEC company facts, read through the Stock Desk filings owner (F-407 B3): one row per filed figure. Never
   * faster than every 6 hours (the owner's shared copy is kept that long). `name` is the filer's name, for display. */
  z.object({ kind: z.literal('filings'), cik: z.string().regex(/^\d{10}$/, 'A CIK has 10 digits.'), name: z.string().min(1).max(200), everyMinutes: z.number().int().min(360).max(7 * 24 * 60) }).strict(),
  /** A table in a Sheet (F-407 C1d-2b). Each save of the sheet sends the table's rows as a new version; nothing reads the
   * sheet on a schedule. `document` and `table` are the sheet's and the table's IDs (a table keeps its ID when it is
   * renamed); `name` and `title` are the table's and the sheet's names when the last version came, for display. */
  z.object({ kind: z.literal('sheet'), document: z.string().regex(SHEET_DOCUMENT_ID_PATTERN), table: z.string().min(1).max(300), name: z.string().trim().min(1).max(255), title: z.string().max(200) }).strict(),
]);
export type DatasetSource = z.infer<typeof datasetSourceSchema>;

/** A Sheet table's live dataset as the sheet shows it (GET /api/datasets/from-sheet/:document): where it stands, its
 * latest version, and every feature that uses it (plan section 12, "Used in" and "Status and changes"). */
export type SheetDatasetLink = {
  /** The table's ID in the document. */
  table: string;
  dataset: Pick<LiveDataset, 'id' | 'name' | 'status' | 'latestRevision' | 'acceptedRevision' | 'key' | 'columns' | 'grants' | 'places'> & { held: number; rows: number; keyNames: string[];
    /** Each row has a point on World Map: its own latitude and longitude, or a places list that gives them. */
    mapReady: boolean;
    /** Research models may read its rows (its grants and the operator's Analytics switch); set by the server's route. */
    modelsReadRows?: boolean };
  /** The newest version received, accepted or not; `sha256` is its file's (the sheet sends a table only when its rows
   * differ from it). */
  latest?: { revision: number; status: RevisionStatus; sha256: string; rows: number; added: number; removed: number; changed: number; passed: number; warned: number; failed: number; heldReasons: string[]; receivedAt: string };
  uses: Array<Pick<DatasetBinding, 'id' | 'mode' | 'pinnedRevision'> & { feature: DatasetBinding['consumer']['feature']; /** The consumer's own ID (a report, a rule). */ consumer: string; label: string }>;
};

export type SchemaChange =
  | { kind: 'added'; column: string; header: string }
  | { kind: 'removed'; column: string; header: string; bound: boolean }
  | { kind: 'renamed'; column: string; from: string; to: string; bound: boolean }
  | { kind: 'retyped'; column: string; from: ColumnType; to: ColumnType; bound: boolean };

/** `ignored`: append mode only, existing keys whose values changed (an append never rewrites a row). */
export type DatasetDiff = { added: number; removed: number; changed: number; unchanged: number; ignored: number; blankKeys: number; repeatedKeys: number; schemaChanges: SchemaChange[] };

/** writing: rows are being saved (invisible until accepted). superseded: a held revision replaced by a newer file. */
export type RevisionStatus = 'writing' | 'accepted' | 'held' | 'rejected' | 'superseded';
export type RevisionActor = 'source' | 'operator';

/** Per column, over the rows of one file: how many cells are filled, the smallest and largest value (numbers, dates),
 * and the number of different values (counted up to 10,000; `distinctCapped` when there are more). */
export type DatasetColumnProfile = { filled: number; min?: number | string; max?: number | string; distinct?: number; distinctCapped?: boolean };
export type DatasetProfile = Record<string, DatasetColumnProfile>;

export type DatasetRowChange = { key: string; kind: 'added' | 'removed' | 'changed'; before?: Record<string, DatasetCell>; after?: Record<string, DatasetCell> };

export type DatasetRevision = {
  datasetId: string;
  revision: number;
  status: RevisionStatus;
  actor: RevisionActor;
  transaction: DatasetTransaction;
  /** SHA-256 of the original file. The dataset store keeps the bytes (sealed, compressed) under the retention rule in
   * DATASET_LIMITS; `originalKept` is false after an old original was let go. The rows of every accepted revision stay. */
  sha256: string;
  originalName: string;
  originalBytes: number;
  originalKept: boolean;
  /** Source time: file modification time, HTTP Last-Modified, or upload time. */
  observedAt: string;
  receivedAt: string;
  schemaVersion: number;
  rows: number;
  diff: DatasetDiff;
  checks: DatasetCheckResult[];
  /** Why a held revision is held, in plain words. */
  heldReasons: string[];
  /** What the reader noticed (a sheet chosen, shortened cells, formulas without saved values). */
  notes: string[];
  sheet?: string;
  /** Up to DATASET_LIMITS.changeExamples changed rows, before and after. */
  examples: DatasetRowChange[];
  profile?: DatasetProfile;
  decidedAt?: string;
  note?: string;
};

export type DatasetSourceState = {
  lastCheckedAt?: string;
  lastChangedAt?: string;
  lastError?: string;
  lastErrorAt?: string;
  etag?: string;
  lastModified?: string;
  mtimeMs?: number;
  size?: number;
  /** Consecutive failed reads of a web address or filings source (sets the back-off). */
  errorCount?: number;
  /** When the dataset was reported stale; cleared by the next accepted revision. */
  staleSince?: string;
  /** Filings source: the newest filing in the facts last read (accession number and filed date). */
  newestAccession?: string;
  newestFiled?: string;
};

export type LiveDataset = {
  contract: typeof LIVE_DATASET_CONTRACT;
  id: string;
  name: string;
  description?: string;
  template?: string;
  transaction: DatasetTransaction;
  read: DatasetRead;
  source: DatasetSource;
  sourceState: DatasetSourceState;
  schemaVersion: number;
  columns: DatasetColumn[];
  /** Column IDs; one to four; row position is never a key. */
  key: string[];
  /** Expected refresh interval and when the data counts as stale. */
  cadence?: { expectedHours: number; staleAfterHours: number };
  checks: DatasetCheck[];
  grants: { sensitivity: 'normal' | 'private' | 'local_only'; agentsMayRead: boolean };
  /** Its Neural Map graph, when the operator added one. */
  graph?: DatasetGraph;
  /** Where its rows take their map points from, when they name places only by a code (B2). */
  places?: DatasetPlaces;
  status: 'active' | 'paused' | 'withdrawn';
  latestRevision: number;
  acceptedRevision: number;
  createdAt: string;
  updatedAt: string;
};

/** Where the dataset's Neural Map graph stands (what Analytics shows). */
export type DatasetGraphState = {
  status: 'waiting' | 'written' | 'refused' | 'failed' | 'too-large';
  message?: string;
  /** The version the graph in Memory comes from (0 before the first write). */
  revision: number;
  mappingHash: string;
  nodes: number; links: number; described: number;
  /** Nodes that were already in Memory, new nodes keyed by a code others share, and nodes kept to this dataset. */
  found: number; created: number; kept: number;
  writtenAt?: string;
};
/** Server-only: the Memory IDs the graph wrote, so a later version updates them and removes what it no longer has. */
export type DatasetGraphRecord = {
  state: DatasetGraphState;
  /** One Memory source per node column (removing the column from the graph withdraws its nodes). */
  sources: Record<string, { sourceId: string; sourceRevision: number }>;
  nodes: Record<string, { objectId: string; label: string; found: boolean }>;
  /** Each relation remembers the source that holds it, so taking it away leaves another dataset's support in place. */
  links: Record<string, { relationId: string; sig: string; sourceId: string }>;
  describes: Record<string, { relationId: string; sig: string; sourceId: string }>;
};

export type DatasetSummary = Pick<LiveDataset, 'id' | 'name' | 'status' | 'latestRevision' | 'acceptedRevision' | 'template' | 'updatedAt' | 'transaction'> & {
  source: DatasetSource['kind'];
  rows: number;
  columns: number;
  held: number;
  stale: boolean;
  lastError?: string;
  bindings: number;
  /** World Map can draw it: it has a latitude and a longitude column, or a places list that gives them. */
  mapReady: boolean;
  /** Has its own latitude and longitude columns, so it can be another dataset's places list. */
  hasPoint: boolean;
};

export type DatasetRow = { key: string; values: Record<string, DatasetCell>; since: number };
export type DatasetRowsPage = { datasetId: string; revision: number; total: number; offset: number; rows: DatasetRow[]; columns: DatasetColumn[] };

export type DatasetChanges = { datasetId: string; from: number; to: number; added: number; removed: number; changed: number; examples: DatasetRowChange[]; truncated: boolean };

export const datasetBindingInputSchema = z.object({
  consumer: z.object({ feature: z.enum(DATASET_CONSUMERS), id: z.string().min(1).max(200), label: shortText(160) }).strict(),
  mode: z.enum(['latest', 'pinned']),
  pinnedRevision: z.number().int().min(1).optional(),
  columns: z.array(columnId).max(DATASET_LIMITS.columns).optional(),
}).strict().refine(value => value.mode === 'latest' || value.pinnedRevision !== undefined, 'A pinned binding needs a revision.');
export type DatasetBindingInput = z.infer<typeof datasetBindingInputSchema>;
export type DatasetBinding = DatasetBindingInput & { id: string; datasetId: string; createdAt: string };

export type DatasetEventKind = 'dataset-created' | 'dataset-updated' | 'revision-accepted' | 'revision-held' | 'revision-rejected' | 'dataset-stale' | 'dataset-withdrawn' | 'source-error';
export type DatasetEvent = { seq: number; kind: DatasetEventKind; datasetId: string; revision?: number; diff?: Pick<DatasetDiff, 'added' | 'removed' | 'changed'>; message?: string; at: string };

/** Meaning edits from the column header menu. Type changes are allowed; the source header and ID never change here. */
export const columnEditSchema = z.object({
  id: columnId,
  name: shortText(120).optional(),
  type: z.enum(COLUMN_TYPES).optional(),
  role: z.enum(COLUMN_ROLES).optional(),
  unit: z.string().trim().max(40).nullable().optional(),
  direction: z.enum(['up-good', 'up-bad', 'neutral']).nullable().optional(),
  place: z.object({ match: z.enum(PLACE_MATCHES) }).strict().nullable().optional(),
  entity: z.object({ kind: z.enum(ENTITY_KINDS), scheme: z.enum(ENTITY_SCHEMES) }).strict().nullable().optional(),
  confirmed: z.boolean().optional(),
}).strict();
export type ColumnEdit = z.infer<typeof columnEditSchema>;

const sha256Text = z.string().regex(/^[0-9a-f]{64}$/);
/** Preview of a staged original (POST /api/datasets/originals returns its SHA-256). */
export const datasetPreviewSchema = z.object({
  original: sha256Text,
  read: datasetReadSchema.partial({ format: true, headerRow: true }).optional(),
  key: z.array(columnId).max(DATASET_LIMITS.keyColumns).optional(),
}).strict();
export type DatasetPreviewInput = z.infer<typeof datasetPreviewSchema>;

export const datasetCreateSchema = z.object({
  name: shortText(DATASET_LIMITS.nameChars),
  description: z.string().max(2000).optional(),
  original: sha256Text,
  read: datasetReadSchema,
  transaction: z.enum(DATASET_TRANSACTIONS).default('snapshot'),
  columns: z.array(datasetColumnSchema).min(1).max(DATASET_LIMITS.columns),
  key: z.array(columnId).min(1).max(DATASET_LIMITS.keyColumns),
  source: datasetSourceSchema.default({ kind: 'upload' }),
  cadence: z.object({ expectedHours: z.number().positive().max(24 * 366), staleAfterHours: z.number().positive().max(24 * 366) }).strict().optional(),
  checks: z.array(datasetCheckSchema).max(DATASET_LIMITS.checks).default([]),
  sensitivity: z.enum(['normal', 'private', 'local_only']).default('normal'),
  /** The template the dataset was set up from (`id.vN`); the server checks it names a template it knows. */
  template: z.string().regex(/^[a-z0-9-]{1,40}\.v\d{1,3}$/).optional(),
  places: datasetPlacesSchema.optional(),
}).strict();
export type DatasetCreateInput = z.infer<typeof datasetCreateSchema>;

export const datasetUpdateSchema = z.object({
  name: shortText(DATASET_LIMITS.nameChars).optional(),
  description: z.string().max(2000).optional(),
  columns: z.array(columnEditSchema).max(DATASET_LIMITS.columns).optional(),
  checks: z.array(datasetCheckSchema).max(DATASET_LIMITS.checks).optional(),
  source: datasetSourceSchema.optional(),
  cadence: z.object({ expectedHours: z.number().positive().max(24 * 366), staleAfterHours: z.number().positive().max(24 * 366) }).strict().nullable().optional(),
  status: z.enum(['active', 'paused']).optional(),
  /** Null takes the dataset off Neural Map. */
  graph: datasetGraphSchema.nullable().optional(),
  /** Null stops taking places from another dataset. */
  places: datasetPlacesSchema.nullable().optional(),
}).strict();
export type DatasetUpdateInput = z.infer<typeof datasetUpdateSchema>;

export const revisionDecisionSchema = z.object({
  decision: z.enum(['accept', 'reject']),
  /** For a held rename: existing column ID → the new header that continues it. */
  renames: z.record(columnId, z.string().max(200)).optional(),
  note: z.string().max(300).optional(),
}).strict();
export type RevisionDecision = z.infer<typeof revisionDecisionSchema>;

/** What the reader found in a file, before any dataset exists. */
export type DatasetPreview = {
  original: string;
  name: string;
  bytes: number;
  read: DatasetRead;
  sheets: string[];
  totalRows: number;
  headers: string[];
  /** First rows as the reader saw them (text), for the setup table. */
  sample: Array<Array<string | number | boolean | null>>;
  columns: DatasetColumn[];
  keys: Array<{ columns: string[]; unique: number; blank: number; repeated: number; rows: number }>;
  notes: string[];
};

/** What a report block, an answer or a dashboard asks to see of a dataset (F-407 A4). Column references are names or IDs;
 * the server resolves them against the dataset and names any it cannot find. */
const columnRef = z.string().trim().min(1).max(120);
/** Each group's latest figure against the average of its `days` before, or against the row 52 weeks earlier. */
export const datasetCompareSchema = z.object({
  value: columnRef, time: columnRef, by: z.array(columnRef).max(3).optional(),
  days: z.number().int().min(2).max(366).default(28), against: z.enum(['average', 'year-ago']).default('average'),
  period: z.enum(['day', 'week']).optional(), aggregate: z.enum(['sum', 'mean']).optional(),
}).strict();
/** One figure: a number column summed, averaged, or its lowest or highest value, over all rows or the latest day or week. */
export const datasetNumberSchema = z.object({
  value: columnRef, aggregate: z.enum(['sum', 'mean', 'min', 'max']).default('sum'),
  over: z.enum(['all', 'latest-day', 'latest-week']).default('all'), time: columnRef.optional(),
}).strict().refine(value => value.over === 'all' || Boolean(value.time), 'The latest day or week needs a time column.');
export const datasetRangeSchema = z.object({ column: columnRef, min: z.number().finite().optional(), max: z.number().finite().optional() }).strict()
  .refine(value => value.min !== undefined || value.max !== undefined, 'A range names a lowest or a highest value.');
export const datasetViewSpecSchema = z.object({
  columns: z.array(columnRef).max(24).optional(),
  where: z.object({ column: columnRef, equals: z.array(z.string().max(200)).min(1).max(50) }).strict().optional(),
  range: datasetRangeSchema.optional(),
  sort: z.object({ column: columnRef, order: z.enum(['asc', 'desc']).default('asc') }).strict().optional(),
  rows: z.number().int().min(1).max(200).optional(),
  chart: z.object({ kind: z.enum(['line', 'bar']).default('line'), x: columnRef, y: columnRef, series: columnRef.optional(), aggregate: z.enum(['sum', 'mean', 'last']).default('sum') }).strict().optional(),
  compare: datasetCompareSchema.optional(),
  number: datasetNumberSchema.optional(),
  /** A pinned revision; the latest accepted one when absent. */
  revision: z.number().int().min(1).optional(),
}).strict();
