import fs from 'node:fs';
import path from 'node:path';
import { CsvRows, csvObjects } from './csvRows';
import { findZipEntry, listZipEntries, readZipEntry, streamZipEntry } from './zipEntries';
import { pauseAfter } from '../../../../platform/memory/server/sliceSizer';

/** Publisher point datasets as compact map layers: one typed array per column, so ~420,000 conflict events take a few
 * MB. Every point keeps its publisher ID; nothing is moved, merged or invented. A row without a usable position is
 * counted (`unplaced`), not guessed. Layers are rebuilt from the retained originals (datasetStore.ts) and never become
 * Memory records one by one: Memory keeps the dataset revision and the per-place figures (placeFigures.ts). */

export type PointLayerId = 'airports' | 'power-plants' | 'conflict-events' | 'population' | 'towns';
export interface PointLayer {
  id: PointLayerId; datasetId: string; revision: string; count: number; unplaced: number;
  lng: Float32Array; lat: Float32Array;
  /** Index into `kinds` (airport type, primary fuel, violence type). */
  kind: Uint8Array; kinds: string[];
  /** The value the layer sizes by: airport rank, capacity in MW, best fatality estimate. NaN when the source has none. */
  size: Float32Array; sizeUnit: string;
  /** Year of the record (commissioning year, event year); 0 when unknown. */
  year: Int16Array;
  /** Publisher ID and readable label per point. */
  ids: string[]; labels: string[];
  /** Codes the publisher gives for the point's place, when it gives them (ISO 3166-1 alpha-2/alpha-3, ISO 3166-2). */
  country: string[]; region: Array<string | null>;
  /** Extra per-point text kept for the detail card, by column name. */
  detail: Record<string, string[]>;
}

function finish(id: PointLayerId, datasetId: string, revision: string, rows: Array<{ lng: number; lat: number; kind: string; size: number; year: number; id: string; label: string; country: string; region: string | null; detail: Record<string, string> }>, unplaced: number, sizeUnit: string, detailKeys: string[]): PointLayer {
  const kinds = [...new Set(rows.map(row => row.kind))].sort();
  if (kinds.length > 255) throw Error(`${id} has more than 255 kinds.`);
  const kindIndex = new Map(kinds.map((kind, index) => [kind, index]));
  const layer: PointLayer = { id, datasetId, revision, count: rows.length, unplaced, lng: new Float32Array(rows.length), lat: new Float32Array(rows.length), kind: new Uint8Array(rows.length), kinds,
    size: new Float32Array(rows.length), sizeUnit, year: new Int16Array(rows.length), ids: [], labels: [], country: [], region: [], detail: Object.fromEntries(detailKeys.map(key => [key, [] as string[]])) };
  rows.forEach((row, index) => {
    layer.lng[index] = row.lng; layer.lat[index] = row.lat; layer.kind[index] = kindIndex.get(row.kind)!; layer.size[index] = row.size; layer.year[index] = row.year;
    layer.ids.push(row.id); layer.labels.push(row.label); layer.country.push(row.country); layer.region.push(row.region);
    for (const key of detailKeys) layer.detail[key].push(row.detail[key] || '');
  });
  return layer;
}

const position = (lng: unknown, lat: unknown) => {
  const x = Number(lng), y = Number(lat);
  return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 180 && Math.abs(y) <= 90 && !(x === 0 && y === 0) ? { lng: x, lat: y } : null;
};

/** OurAirports `airports.csv`. Closed airports are kept out of the layer (the file lists them as type "closed"). */
export const AIRPORT_RANK: Record<string, number> = { large_airport: 4, medium_airport: 3, small_airport: 2, seaplane_base: 1.5, heliport: 1, balloonport: 1 };
export function readAirports(directory: string, revision: string): PointLayer {
  const { records } = csvObjects(fs.readFileSync(path.join(directory, 'airports.csv'), 'utf8'));
  let unplaced = 0;
  const rows = [];
  for (const record of records) {
    if (record.type === 'closed' || !AIRPORT_RANK[record.type]) continue;
    const at = position(record.longitude_deg, record.latitude_deg);
    if (!at) { unplaced += 1; continue; }
    const codes = [record.iata_code, record.icao_code || record.gps_code].filter(Boolean).join(' · ');
    rows.push({ ...at, kind: record.type, size: AIRPORT_RANK[record.type], year: 0, id: `ourairports:${record.id}`, label: record.name || record.ident,
      country: record.iso_country || '', region: /^[A-Z]{2}-[A-Z0-9]{1,3}$/.test(record.iso_region || '') ? record.iso_region : null,
      detail: { codes, municipality: record.municipality || '', scheduled: record.scheduled_service === 'yes' ? 'Scheduled passenger service' : '', elevationFt: record.elevation_ft || '' } });
  }
  return finish('airports', 'ourairports', revision, rows, unplaced, 'rank', ['codes', 'municipality', 'scheduled', 'elevationFt']);
}

/** WRI Global Power Plant Database v1.3.0 (`global_power_plant_database.csv` inside the zip). */
export function readPowerPlants(directory: string, revision: string): PointLayer {
  const zip = fs.readFileSync(path.join(directory, 'global_power_plant_database_v_1_3.zip'));
  const entry = findZipEntry(listZipEntries(zip, { entries: 16 }), 'global_power_plant_database.csv');
  if (!entry) throw Error('The power plant archive has no global_power_plant_database.csv.');
  const { records } = csvObjects(readZipEntry(zip, entry).toString('utf8'));
  let unplaced = 0;
  const rows = [];
  for (const record of records) {
    const at = position(record.longitude, record.latitude);
    if (!at) { unplaced += 1; continue; }
    const capacity = Number(record.capacity_mw), year = Math.round(Number(record.commissioning_year));
    rows.push({ ...at, kind: record.primary_fuel || 'Other', size: Number.isFinite(capacity) ? capacity : NaN, year: Number.isFinite(year) && year > 1800 && year < 2100 ? year : 0,
      id: `wri-gppd:${record.gppd_idnr}`, label: record.name || record.gppd_idnr, country: record.country || '', region: null,
      detail: { owner: record.owner || '', otherFuels: [record.other_fuel1, record.other_fuel2, record.other_fuel3].filter(Boolean).join(', '), source: record.source || '' } });
  }
  return finish('power-plants', 'wri-power-plants', revision, rows, unplaced, 'MW', ['owner', 'otherFuels', 'source']);
}

const VIOLENCE: Record<string, string> = { '1': 'state-based', '2': 'non-state', '3': 'one-sided' };
/** UCDP GED 26.1 (`GEDEvent_v26_1.csv` inside the zip), streamed: the member is about 274 MB. Events whose position the
 * publisher marks as country-level or coarser (`where_prec` 6-7) keep their published coordinates and say so in the
 * detail card; they are never moved. */
export async function readConflictEvents(directory: string, revision: string, pause: () => Promise<void>): Promise<PointLayer> {
  const zip = fs.readFileSync(path.join(directory, 'ged261-csv.zip'));
  const entry = findZipEntry(listZipEntries(zip, { entries: 8 }), /\.csv$/i);
  if (!entry) throw Error('The UCDP archive has no CSV file.');
  const reader = new CsvRows({ maxFields: 80 }), decoder = new TextDecoder();
  let header: string[] | null = null, columns = new Map<string, number>(), unplaced = 0, seen = 0;
  const rows: Parameters<typeof finish>[3] = [];
  const take = (row: string[]) => {
    if (!header) { header = row; columns = new Map(row.map((name, index) => [name, index])); return; }
    if (row.length !== header.length) { unplaced += 1; return; }
    const get = (name: string) => { const index = columns.get(name); return index === undefined ? '' : row[index]; };
    const at = position(get('longitude'), get('latitude'));
    if (!at) { unplaced += 1; return; }
    const deaths = Number(get('best')), year = Number(get('year'));
    rows.push({ ...at, kind: VIOLENCE[get('type_of_violence')] || 'other', size: Number.isFinite(deaths) ? deaths : NaN, year: Number.isFinite(year) ? year : 0,
      id: `ucdp-ged:${get('id')}`, label: get('dyad_name') || get('conflict_name'), country: get('country'), region: null,
      detail: { date: get('date_start'), dateEnd: get('date_end'), where: get('where_description'), precision: get('where_prec'), deathsLow: get('low'), deathsHigh: get('high'), adm1: get('adm_1') } });
  };
  const step = pauseAfter(pause);
  for await (const chunk of streamZipEntry(zip, entry)) {
    // Chunks are 1 MB: parsing one takes about 9 ms, so the time budget decides when to wait.
    for (const row of reader.push(decoder.decode(chunk, { stream: true }))) take(row);
    seen += chunk.length;
    await step();
  }
  for (const row of reader.end()) take(row);
  return finish('conflict-events', 'ucdp-ged', revision, rows, unplaced, 'deaths (best estimate)', ['date', 'dateEnd', 'where', 'precision', 'deathsLow', 'deathsHigh', 'adm1']);
}

/** GeoNames populated places (cities500: every place of 500 people or more) as a point layer, for the names a located
 * scene shows to say where it is. Sized by population; the kind is GeoNames' feature code (PPLC capital, PPLA seat of a
 * first-level division, PPL populated place, ...). */
export function townsLayer(cities: ReadonlyArray<{ geonameId: string; name: string; iso2: string; admin1: string; featureCode: string; lat: number; lng: number; population: number | null }>, revision: string): PointLayer {
  const rows = cities.map(city => ({ lng: city.lng, lat: city.lat, kind: city.featureCode || 'PPL', size: city.population ?? NaN, year: 0, id: `geonames:${city.geonameId}`, label: city.name,
    country: city.iso2, region: city.admin1 ? `${city.iso2}-${city.admin1}` : null, detail: {} }));
  return finish('towns', 'geonames', revision, rows, 0, 'people', []);
}

/** The columns of a layer that hold numbers: all a view needs to choose its points. */
export type PointColumns = Omit<PointLayer, 'ids' | 'labels' | 'country' | 'region' | 'detail'>;

/** Points inside a box, largest first, at most `limit`. Boxes may cross the antimeridian (west > east). A year bound
 * leaves out rows without a year, unless `keepUndated` (power plants on the map timeline: a plant with no stated
 * commissioning year is still shown, and counted in `undated`, rather than dropped as if it were built later). */
export function queryPointLayer(layer: PointColumns, box: { west: number; south: number; east: number; north: number }, options: { limit: number; kinds?: Set<string>; yearFrom?: number; yearTo?: number; keepUndated?: boolean; areas?: ReadonlyArray<typeof box> }) {
  const wraps = box.west > box.east;
  const kindAllowed = options.kinds ? new Uint8Array(layer.kinds.length).map((_, index) => options.kinds!.has(layer.kinds[index]) ? 1 : 0) : null;
  const size = (index: number) => Number.isNaN(layer.size[index]) ? -1 : layer.size[index];
  const order = (a: number, b: number) => size(b) - size(a) || a - b;
  // Only the largest are kept while reading: a whole-world view sorted 230,000 towns to show 2,000.
  let hits: number[] = [], last = -1;
  let inBox = 0, undated = 0;
  for (let index = 0; index < layer.count; index++) {
    const lat = layer.lat[index], lng = layer.lng[index];
    if (lat < box.south || lat > box.north) continue;
    if (wraps ? lng < box.west && lng > box.east : lng < box.west || lng > box.east) continue;
    if (kindAllowed && !kindAllowed[layer.kind[index]]) continue;
    const year = layer.year[index];
    if (!year && options.keepUndated) undated += 1;
    else if ((options.yearFrom && (!year || year < options.yearFrom)) || (options.yearTo && (!year || year > options.yearTo))) continue;
    // A large event in the gap between two watched areas must not fill the result limit.
    if (options.areas && !options.areas.some(area => lat >= area.south && lat <= area.north &&
      (area.west > area.east ? lng >= area.west || lng <= area.east : lng >= area.west && lng <= area.east))) continue;
    inBox += 1;
    if (last >= 0 && order(last, index) < 0) continue;
    hits.push(index);
    if (hits.length >= options.limit * 2 + 64) { hits = hits.sort(order).slice(0, options.limit); last = hits[hits.length - 1]; }
  }
  return { inBox, undated, rows: hits.sort(order).slice(0, options.limit) };
}
