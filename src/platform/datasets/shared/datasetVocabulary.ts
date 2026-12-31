/**
 * Live dataset vocabulary (F-407): limits, column meanings and their words, with no validator, so a view can read them
 * without loading the request schemas. `datasetContract.ts` re-exports all of it; the contract is the one source.
 */
export const LIVE_DATASET_CONTRACT = 'gods-eye.dataset.v1' as const;

export const DATASET_LIMITS = Object.freeze({
  rows: 250_000,
  columns: 200,
  cellChars: 4_000,
  nameChars: 160,
  checks: 40,
  bindings: 200,
  keyColumns: 4,
  pageRows: 500,
  changeExamples: 200,
  /** All cells of one revision (rows × columns read). */
  cells: 5_000_000,
  /** One original file. */
  fileBytes: 64 * 1024 * 1024,
  /** All retained dataset originals, stored compressed. */
  originalsBytes: 1024 * 1024 * 1024,
  /** Newest revisions per dataset whose original is always kept (plus revision 1, held and pinned revisions). */
  keptOriginals: 20,
  /** An uploaded file that no dataset uses yet is kept this long. */
  stagedHours: 24,
  /** Dataset events kept for replay. */
  events: 2_000,
  /** Neural Map graph (plan section 12): node columns, links between them and numbers per node. */
  graphNodeColumns: 4,
  graphLinks: 4,
  graphNumbers: 6,
  /** Nodes and distinct linked pairs one dataset puts on Neural Map; above this nothing is written. */
  graphNodes: 2_000,
  graphPairs: 2_000,
});

export const DATASET_ID_PATTERN = /^ds_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const COLUMN_ID_PATTERN = /^c[1-9]\d{0,3}$/;

export const DATASET_FORMATS = ['csv', 'tsv', 'xlsx', 'json'] as const;
export const COLUMN_TYPES = ['number', 'text', 'boolean', 'date', 'datetime'] as const;
/** What a column means to the other features (plan section 12). `latitude`/`longitude` together are a place. */
export const COLUMN_ROLES = ['measure', 'dimension', 'time', 'place', 'latitude', 'longitude', 'entity', 'note', 'none'] as const;
export const PLACE_MATCHES = ['un-locode', 'iata', 'icao', 'country', 'name'] as const;
export const ENTITY_KINDS = ['organization', 'person', 'vessel', 'instrument', 'facility', 'other'] as const;
export const ENTITY_SCHEMES = ['imo', 'mmsi', 'lei', 'cik', 'ticker', 'figi', 'name'] as const;
export const DATASET_TRANSACTIONS = ['snapshot', 'append', 'update'] as const;

export type DatasetFormat = (typeof DATASET_FORMATS)[number];
export type ColumnType = (typeof COLUMN_TYPES)[number];
export type ColumnRole = (typeof COLUMN_ROLES)[number];
export type PlaceMatch = (typeof PLACE_MATCHES)[number];
export type EntityKind = (typeof ENTITY_KINDS)[number];
export type EntityScheme = (typeof ENTITY_SCHEMES)[number];
export type DatasetTransaction = (typeof DATASET_TRANSACTIONS)[number];

/** A stored cell. Dates are ISO strings (`YYYY-MM-DD` or a UTC instant); missing is null, never zero. */
export type DatasetCell = string | number | boolean | null;

export const DATASET_CONSUMERS = ['report-studio', 'world-map', 'neural-map', 'alerts', 'intel-search', 'analytics'] as const;
export function isDatasetId(value: unknown): value is string {
  return typeof value === 'string' && DATASET_ID_PATTERN.test(value);
}

/** The words the app uses for a column's meaning (plan section 12). */
export function columnMeaningLabel(column: { role: ColumnRole; place?: { match: PlaceMatch }; entity?: { kind: EntityKind; scheme: EntityScheme } }): string {
  switch (column.role) {
    case 'measure': return 'Number';
    case 'dimension': return 'Category';
    case 'time': return 'Time';
    case 'latitude': return 'Latitude';
    case 'longitude': return 'Longitude';
    case 'place': return column.place ? `Place · ${PLACE_MATCH_LABELS[column.place.match]}` : 'Place';
    case 'entity': return column.entity ? ENTITY_KIND_LABELS[column.entity.kind] : 'Thing';
    case 'note': return 'Note';
    default: return 'Not used';
  }
}

export const PLACE_MATCH_LABELS: Readonly<Record<PlaceMatch, string>> = Object.freeze({
  'un-locode': 'port or location code', iata: 'airport code (IATA)', icao: 'airport code (ICAO)', country: 'country', name: 'place name',
});
export const ENTITY_KIND_LABELS: Readonly<Record<EntityKind, string>> = Object.freeze({
  organization: 'Company or organization', person: 'Person', vessel: 'Vessel', instrument: 'Market instrument', facility: 'Facility', other: 'Thing',
});

const COMPARE_WORDS = { '<': 'is less than', '<=': 'is at most', '=': 'equals', '>=': 'is at least', '>': 'is more than' } as const;
type CheckShape =
  | { kind: 'required-columns'; columns: readonly string[] }
  | { kind: 'range'; column: string; min?: number; max?: number }
  | { kind: 'allowed-values'; column: string; values: readonly string[] }
  | { kind: 'not-blank' | 'not-future'; column: string }
  | { kind: 'row-drop'; maxDropPercent: number }
  | { kind: 'compare'; left: string; op: keyof typeof COMPARE_WORDS; right: string };

/** One plain sentence per check, the same in the check list, a version's results and its held reason. `name` turns a
 * column ID into its name; a column that is gone reads as "a removed column", never as its internal ID. */
export function datasetCheckSentence(check: CheckShape, name: (columnId: string) => string | undefined): string {
  const column = (id: string) => name(id) ?? 'a removed column';
  switch (check.kind) {
    case 'required-columns': return `${check.columns.map(column).join(', ')} ${check.columns.length === 1 ? 'is' : 'are'} in the file`;
    case 'range': return check.min !== undefined && check.max !== undefined ? `${column(check.column)} from ${check.min} to ${check.max}`
      : check.min !== undefined ? `${column(check.column)} at least ${check.min}` : `${column(check.column)} at most ${check.max}`;
    case 'allowed-values': return `${column(check.column)} is one of ${check.values.slice(0, 6).join(', ')}${check.values.length > 6 ? ` and ${check.values.length - 6} more` : ''}`;
    case 'not-blank': return `${column(check.column)} is never blank`;
    case 'not-future': return `${column(check.column)} is not in the future`;
    case 'row-drop': return `Rows do not drop by more than ${check.maxDropPercent}%`;
    case 'compare': return `${column(check.left)} ${COMPARE_WORDS[check.op]} ${column(check.right)}`;
  }
}
