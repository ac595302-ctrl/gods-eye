import type { DatasetCell } from './datasetVocabulary';
import type { DatasetViewColumn } from './datasetView';

/**
 * A live dataset as a World Map layer table (F-407 A4): the rows as text cells, and which columns hold the place, the
 * label, the numbers, the dates and the categories, read from the meanings the operator confirmed in Analytics. Nothing
 * is guessed from header names, and a place given only as a code (a port or airport code, a country) is reported as not
 * yet placeable rather than matched by name. Pure and zod-free, so the server route, World Map and the tests share it.
 */
export type DatasetLayerColumn = DatasetViewColumn & { place?: { match: string } };
export type DatasetLayerColumns = { lat: number; lng: number; label: number; numeric: number[]; dates: number[]; categories: number[] };
/** How rows that name a place by a code were placed with a places list (B2). */
export type DatasetLayerPlaced = {
  from: string; name: string; revision: number; column: string;
  /** Rows given a point; rows whose code the list does not have; codes the list gives two different points for. */
  matched: number; unmatched: number; ambiguous: number;
  /** Up to five codes the list does not have, as the rows write them. */
  missing: string[];
};
export type DatasetLayerAnswer = {
  datasetId: string; name: string; revision: number; latestRevision: number; acceptedAt: string | null; status: string;
  /** Rows in the revision, and whether the layer holds fewer (MAX rows). */
  total: number; truncated: boolean;
  /** Column IDs of the dataset; empty for the latitude and longitude a places list adds. */
  headers: string[]; columnIds: string[]; rows: string[][];
  placed?: DatasetLayerPlaced;
} & ({ columns: DatasetLayerColumns; problem?: undefined } | { columns?: undefined; problem: string });

export const DATASET_LAYER_MAX_ROWS = 50_000;

const CODE_WORDS: Record<string, string> = { 'un-locode': 'port codes (UN/LOCODE)', iata: 'airport codes (IATA)', icao: 'airport codes (ICAO)', country: 'country names or codes', name: 'place names' };

export function datasetLayerColumns(columns: readonly DatasetLayerColumn[]): DatasetLayerColumns | { problem: string } {
  const lat = columns.findIndex(column => column.role === 'latitude');
  const lng = columns.findIndex(column => column.role === 'longitude');
  if (lat < 0 || lng < 0) {
    // A code column is named before a name column: only a code can be looked up.
    const coded = columns.find(column => column.role === 'place' && column.place && column.place.match !== 'name') ?? columns.find(column => column.role === 'place');
    // A code can be looked up in a places list; a name never is.
    if (coded?.place?.match === 'name' || (coded && !coded.place)) return { problem: `“${coded.name}” holds place names, which are not matched to points. Mark a latitude and a longitude column in Analytics (Live data, Columns) to put this dataset on the map.` };
    if (coded) return { problem: `“${coded.name}” holds ${CODE_WORDS[coded.place!.match] ?? 'place codes'}, which are not guessed into points. In Analytics (Live data, Columns), choose a places list to look them up in, or mark a latitude and a longitude column.` };
    return { problem: 'Mark a latitude and a longitude column in Analytics (Live data, Columns), or choose a places list there that gives a point for each code, to put this dataset on the map.' };
  }
  const numeric: number[] = [], dates: number[] = [], categories: number[] = [];
  columns.forEach((column, index) => {
    if (index === lat || index === lng) return;
    if (column.type === 'date' || column.type === 'datetime' || column.role === 'time') dates.push(index);
    else if (column.type === 'number') numeric.push(index);
    else if (column.role === 'dimension' || column.role === 'place' || column.role === 'entity') categories.push(index);
  });
  // Measures the operator marked come first, so the layer opens on one of them.
  numeric.sort((a, b) => Number(columns[b].role === 'measure') - Number(columns[a].role === 'measure'));
  if (!numeric.length && !dates.length) return { problem: 'This dataset has no number or date column to measure on the map.' };
  const text = (role: string) => columns.findIndex((column, index) => index !== lat && index !== lng && column.role === role && column.type !== 'number');
  // A readable place name labels a point before a place code.
  const placeName = columns.findIndex((column, index) => index !== lat && index !== lng && column.role === 'place' && column.place?.match === 'name' && column.type !== 'number');
  const label = [text('entity'), placeName, text('place'), text('dimension'), columns.findIndex((column, index) => index !== lat && index !== lng && column.type === 'text')].find(index => index >= 0);
  return { lat, lng, label: label ?? lat, numeric, dates, categories };
}

/** A stored cell as layer text: numbers unformatted (the layer reads them back), missing as empty, never zero. */
export function datasetLayerCell(value: DatasetCell | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

/** The layer's rows as CSV, the complete input a kept layer records (formula-looking cells are quoted as text). */
export function datasetLayerCsv(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const cell = (value: string) => /^[=+\-@]/.test(value) && !/^-?\d/.test(value) ? `"'${value.replace(/"/g, '""')}"` : /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  return [headers, ...rows].map(row => row.map(cell).join(',')).join('\n') + '\n';
}
