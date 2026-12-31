import { DATASET_LAYER_MAX_ROWS, datasetLayerCell, datasetLayerColumns, type DatasetLayerAnswer, type DatasetLayerColumn, type DatasetLayerPlaced } from '../shared/datasetLayer';
import { placeCode, placesPoint } from '../shared/datasetPlaces';
import type { DatasetCell, LiveDataset } from '../shared/datasetContract';
import type { LiveDatasetStore } from './datasetStore';
import { readPlacesIndex } from './datasetPlacesIndex';

/**
 * Reads one accepted revision of a dataset as a World Map layer table (F-407 A4): keyset slices with a yield between
 * them, at most DATASET_LAYER_MAX_ROWS rows (the computed layer's own limit), and a deadline. A table cut short says so.
 * A dataset that names its places only by a code takes its points from its places list (B2): the list's accepted
 * version, matched by an exact code; a row whose code the list does not have, or gives two points for, has no point.
 */
const SLICE = 2_000;
const DEADLINE_MS = 8_000;
const closed = () => Object.assign(new Error('Request closed.'), { statusCode: 499 });
const pause = () => new Promise<void>(resolve => setImmediate(resolve));

type PlaceIndex = { points: Map<string, readonly [number, number] | null>; ambiguous: number; cut: boolean };

const coordinate = (value: DatasetCell | undefined, limit: number) => {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(value) ? Number(value) : NaN;
  return Number.isFinite(number) && Math.abs(number) <= limit ? number : null;
};

/** The list's points by code: only rows with a valid latitude and longitude count; two different points place nothing. */
async function placeIndex(store: LiveDatasetStore, list: LiveDataset, key: string, point: { lat: string; lng: string }, signal?: AbortSignal): Promise<PlaceIndex> {
  const index = await readPlacesIndex(store, list, key, [point.lat, point.lng], { reader: 'point', signal, accept: cells => {
    const lat = coordinate(cells[point.lat], 90), lng = coordinate(cells[point.lng], 180);
    return lat === null || lng === null ? null : { [point.lat]: lat, [point.lng]: lng };
  } });
  const points = new Map([...index.entries].map(([code, cells]) => [code, cells ? [cells[point.lat] as number, cells[point.lng] as number] as const : null]));
  return { points, ambiguous: index.ambiguous, cut: index.cut };
}

type Places = { columns: DatasetLayerColumn[]; codeAt: number; index: PlaceIndex; placed: DatasetLayerPlaced } | { problem: string };

async function placesFor(store: LiveDatasetStore, dataset: LiveDataset, present: DatasetLayerColumn[], signal?: AbortSignal): Promise<Places | null> {
  const places = dataset.places;
  if (!places) return null;
  let list: LiveDataset;
  try { list = store.get(places.from); } catch { return { problem: 'Its places list is not on this device any more. Choose another in Analytics (Live data, Columns).' }; }
  if (list.status === 'withdrawn') return { problem: `Its places list “${list.name}” was withdrawn, so its rows have no points. Choose another in Analytics (Live data, Columns).` };
  if (!list.acceptedRevision) return { problem: `Its places list “${list.name}” has no accepted version yet.` };
  const point = placesPoint(list.columns);
  if (!point || !list.columns.some(column => column.id === places.key && column.missingSince === undefined)) return { problem: `Its places list “${list.name}” no longer has the code, latitude and longitude columns it was chosen for.` };
  const codeAt = present.findIndex(column => column.id === places.column);
  if (codeAt < 0) return { problem: 'The column its places are looked up by is not in this version.' };
  const index = await placeIndex(store, list, places.key, point, signal);
  const columns: DatasetLayerColumn[] = [...present,
    { id: '', name: `Latitude (from ${list.name})`, type: 'number', role: 'latitude' },
    { id: '', name: `Longitude (from ${list.name})`, type: 'number', role: 'longitude' }];
  return { columns, codeAt, index, placed: { from: list.id, name: list.name, revision: list.acceptedRevision, column: present[codeAt].name, matched: 0, unmatched: 0, ambiguous: index.ambiguous, missing: [] } };
}

export async function readDatasetLayer(store: LiveDatasetStore, datasetId: string, pinned: number | undefined, signal?: AbortSignal): Promise<DatasetLayerAnswer> {
  const dataset = store.get(datasetId);
  const revision = pinned ?? dataset.acceptedRevision;
  const record = revision ? store.revision(datasetId, revision) : undefined;
  const present = dataset.columns.filter(column => column.missingSince === undefined || column.missingSince > revision);
  const base = { datasetId, name: dataset.name, revision, latestRevision: dataset.acceptedRevision, status: dataset.status, headers: present.map(column => column.name), columnIds: present.map(column => column.id) };
  if (dataset.status === 'withdrawn') return { ...base, acceptedAt: null, total: 0, truncated: false, rows: [], problem: 'This dataset was withdrawn, so it is not shown on the map.' };
  if (!record || record.status !== 'accepted') return { ...base, acceptedAt: null, total: 0, truncated: false, rows: [], problem: revision ? `Version ${revision} has no accepted rows.` : 'This dataset has no accepted version yet.' };
  const answer = { ...base, acceptedAt: record.decidedAt ?? record.receivedAt, total: record.rows };
  let columns = datasetLayerColumns(present);
  // Its own latitude and longitude come first; a places list is read only when the dataset has none.
  const found = 'problem' in columns ? await placesFor(store, dataset, present, signal) : null;
  if (found && 'problem' in found) return { ...answer, truncated: false, rows: [], problem: found.problem };
  const places = found && !('problem' in found) ? found : null;
  if (places) columns = datasetLayerColumns(places.columns);
  if ('problem' in columns) return { ...answer, truncated: false, rows: [], problem: columns.problem };
  const rows: string[][] = [];
  const missing = new Set<string>();
  const started = Date.now();
  let after = 0, truncated = false;
  for (;;) {
    if (signal?.aborted) throw closed();
    const slice = store.rowSlice(datasetId, revision, after, SLICE);
    for (const row of slice.rows) {
      if (rows.length === DATASET_LAYER_MAX_ROWS) { truncated = true; break; }
      const cells = present.map(column => datasetLayerCell(row.values[column.id]));
      if (places) {
        const written = row.values[present[places.codeAt].id];
        const code = placeCode(written);
        const point = code ? places.index.points.get(code) : undefined;
        if (point) { cells.push(String(point[0]), String(point[1])); places.placed.matched += 1; }
        else {
          cells.push('', '');
          places.placed.unmatched += 1;
          if (code && point === undefined && missing.size < 5) missing.add(datasetLayerCell(written));
        }
      }
      rows.push(cells);
    }
    if (truncated || slice.last === null || slice.rows.length < SLICE) break;
    after = slice.last;
    if (Date.now() - started > DEADLINE_MS) { truncated = true; break; }
    await pause();
  }
  if (!places) return { ...answer, truncated, rows, columns };
  const placed = { ...places.placed, missing: [...missing] };
  const headers = places.columns.map(column => column.name), columnIds = places.columns.map(column => column.id);
  if (!placed.matched) return { ...answer, headers, columnIds, truncated, rows: [], placed, problem: `None of the codes in “${placed.column}” are in “${placed.name}”${placed.missing.length ? ` (for example ${placed.missing.join(', ')})` : ''}. Check that both columns hold the same kind of code.` };
  if (places.index.cut) truncated = true;
  return { ...answer, headers, columnIds, truncated, rows, columns, placed };
}
