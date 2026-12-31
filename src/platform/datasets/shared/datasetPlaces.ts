import type { DatasetCell } from './datasetVocabulary';

/**
 * Places from another dataset (F-407 B2). A dataset whose rows name a place only by a code (a port ID, a UN/LOCODE)
 * takes its map points from a places list: another live dataset with one row per code and a latitude and a longitude.
 * Rows are matched by an exact code, never by a name; a code the list gives two different points for places nothing.
 * Pure and zod-free, so the server, Analytics, World Map and the tests share one rule.
 */
export type DatasetPlaces = {
  /** The places list (a dataset ID). */
  from: string;
  /** This dataset's column that holds the codes. */
  column: string;
  /** The places list's column that holds the same codes. */
  key: string;
};

type PlacesColumn = { id: string; name: string; role: string; missingSince?: number; place?: { match: string }; entity?: { scheme: string } };
type PlacesDataset = { id: string; name: string; status: string; key: readonly string[]; columns: readonly PlacesColumn[]; grants: { sensitivity: string } };

const SENSITIVITY_RANK: Record<string, number> = { normal: 0, private: 1, local_only: 2 };
const present = (columns: readonly PlacesColumn[]) => columns.filter(column => column.missingSince === undefined);
/** A name is not a code: a place or thing named only by its name is never matched to a list. */
const isName = (column: PlacesColumn) => (column.role === 'place' && column.place?.match === 'name') || (column.role === 'entity' && column.entity?.scheme === 'name');

/** The list's latitude and longitude columns, when it has both. */
export function placesPoint(columns: readonly PlacesColumn[]): { lat: string; lng: string } | null {
  const live = present(columns);
  const lat = live.find(column => column.role === 'latitude'), lng = live.find(column => column.role === 'longitude');
  return lat && lng ? { lat: lat.id, lng: lng.id } : null;
}

/** Codes compare without case or spaces ("nl rtm" is NLRTM); numbers compare as written; empty is no code. */
export function placeCode(value: DatasetCell | undefined): string | null {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null;
  if (typeof value !== 'string') return null;
  const code = value.replace(/\s+/g, '').toUpperCase();
  return code ? code : null;
}

/** Why this dataset cannot take its places from that list, in the operator's words; null when it can. */
export function placesProblem(self: PlacesDataset, list: PlacesDataset | undefined, places: DatasetPlaces): string | null {
  if (!list) return 'That places list is not on this device.';
  if (list.id === self.id) return 'A dataset cannot be its own places list.';
  if (list.status === 'withdrawn') return `“${list.name}” was withdrawn, so it cannot place rows.`;
  if (placesPoint(self.columns)) return 'This dataset has its own latitude and longitude columns.';
  if (!placesPoint(list.columns)) return `“${list.name}” has no latitude and longitude columns to place rows with.`;
  const own = placesColumnProblem(self.columns, places);
  if (own) return own;
  const key = present(list.columns).find(item => item.id === places.key);
  if (!key) return `The code column is not in “${list.name}”.`;
  if (isName(key)) return NAME_PROBLEM;
  // A list readable by fewer people would put its points into a layer, report or record readable by more.
  if ((SENSITIVITY_RANK[list.grants.sensitivity] ?? 2) > (SENSITIVITY_RANK[self.grants.sensitivity] ?? 2)) return `“${list.name}” may be read by fewer people than this dataset, so its points cannot be added here.`;
  return null;
}

const NAME_PROBLEM = 'Places are matched by a code, never by a name: choose a code column on both sides.';

/** Whether this dataset's own code column can still be matched (an edit to its columns is checked with this). */
export function placesColumnProblem(columns: readonly PlacesColumn[], places: DatasetPlaces): string | null {
  const column = present(columns).find(item => item.id === places.column);
  if (!column) return 'The code column is not in this dataset.';
  return isName(column) ? NAME_PROBLEM : null;
}

/** The columns a dependent reads from its places list (a version of the list that drops one waits for the operator). */
export function placesColumns(list: { columns: readonly PlacesColumn[] }, places: DatasetPlaces, graphRefs: readonly string[] = []): string[] {
  const point = placesPoint(list.columns);
  const read = graphRefs.filter(isPlacesRef).map(placesRefColumn).filter(id => list.columns.some(column => column.id === id));
  return [...new Set([places.key, ...(point ? [point.lat, point.lng] : []), ...read])];
}

/** The Used-in entry a dependent records on its places list. */
export const placesConsumerId = (datasetId: string) => `places:${datasetId}`;

/**
 * A dependent's Neural Map graph may read its places list's columns (B2b): a port-ID file then makes port nodes keyed by
 * the list's UN/LOCODE, the same records a UN/LOCODE file makes. Such a column is named `p.` plus the list's column ID.
 */
export const PLACES_REF = 'p.';
export const isPlacesRef = (ref: string) => ref.startsWith(PLACES_REF);
export const placesRefColumn = (ref: string) => ref.slice(PLACES_REF.length);

/** The places list's present columns as the dependent's graph sees them: `p.` IDs, the list named in each column name. */
export function placesGraphColumns<T extends PlacesColumn>(list: { name: string; columns: readonly T[] }): T[] {
  return list.columns.filter(column => column.missingSince === undefined).map(column => ({ ...column, id: PLACES_REF + column.id, name: `${column.name} (from “${list.name}”)` }));
}
