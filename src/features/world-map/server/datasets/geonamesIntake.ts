import fs from 'node:fs';
import path from 'node:path';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { parseGeoNames, seedGeoNamesHierarchyInSlices, type GeoNamesSeedCounts, type ParsedGeoNames } from '../../../../platform/memory/server/hierarchy/geonamesSeed';
import { commitDatasetBatch, datasetRevision, datasetRevisionObject, fmt, ingestDatasetSource } from './datasetRecords';
import type { WorldDatasetSpec } from './catalog';
import type { DatasetManifest } from './datasetStore';
import { findZipEntry, listZipEntries, streamZipEntry } from './zipEntries';
import { pauseAfter } from '../../../../platform/memory/server/sliceSizer';

/** One GeoNames revision into Unified Memory: one source and one dataset-revision record for the revision (its file
 * manifest, licence and counts, never the file contents), and every country, division and populated place as its own
 * place record with its registry parents (hierarchy/geonamesSeed.ts). Slices wait for foreground requests; a stopped
 * run continues where it stopped (finished places are skipped by their fingerprint). The dataset record is written
 * last, so its presence means the revision is complete. */

type Store = Pick<IntelRuntimeStore, 'ingestWorldMemoryEnvelopeV2' | 'commitWorldMemoryPromotionBatch' | 'getWorldMemoryObject' | 'linkAdmittedWorldMemoryHierarchy'
  | 'upsertWorldMemoryObject' | 'upsertWorldMemoryObjects' | 'inWorldMemoryTransaction'>;

export type GeoNamesRetention =
  | { status: 'kept'; replayed: boolean; complete: true; sourceId: string; datasetObjectId: string; counts: GeoNamesSeedCounts | null }
  | { status: 'stopped'; sourceId: string; counts: GeoNamesSeedCounts }
  | { status: 'withdrawn'; datasetKey: string };


/** Which populated places become Memory records now: 15,000 people or more, and every national or first-level
 * capital. Measured 27 Nov 2026 on a copy of the operator profile: about 5 KB per place with one parent link, so all
 * 237,408 places would add about 1.4 GB; this rule keeps 35,364. The rest stay in the retained file, drawn and found
 * from it, and are admitted when something references them. */
export const GEONAMES_ADMISSION = { minPopulation: 15_000, capitals: ['PPLC', 'PPLA', 'PPLG'] as readonly string[] };
export const admitGeoNamesCity = (city: { population: number | null; featureCode: string }) =>
  (city.population ?? 0) >= GEONAMES_ADMISSION.minPopulation || GEONAMES_ADMISSION.capitals.includes(city.featureCode);

/** Split a large text at line ends into pieces of about `size` characters, so parsing can pause between them. */
function linePieces(text: string, size = 4_000_000) {
  const pieces: string[] = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + size);
    if (end < text.length) { const newline = text.indexOf('\n', end); end = newline < 0 ? text.length : newline + 1; }
    pieces.push(text.slice(start, end));
    start = end;
  }
  return pieces;
}

export async function readGeoNamesRevision(directory: string, pause: () => Promise<void>, options: { minCityPopulation?: number } = {}): Promise<ParsedGeoNames> {
  const read = (name: string) => fs.readFileSync(path.join(directory, name), 'utf8');
  const countryInfo = read('countryInfo.txt'), admin1Codes = read('admin1CodesASCII.txt'), admin2Codes = read('admin2Codes.txt');
  const zip = fs.readFileSync(path.join(directory, 'cities500.zip'));
  const entry = findZipEntry(listZipEntries(zip, { entries: 8 }), 'cities500.txt');
  if (!entry) throw Error('cities500.zip has no cities500.txt.');
  // Inflated in 1 MB steps with pauses (the whole member is 42 MB: one block took a few hundred ms).
  const decoder = new TextDecoder(), step = pauseAfter(pause);
  let cities = '';
  for await (const chunk of streamZipEntry(zip, entry)) { cities += decoder.decode(chunk, { stream: true }); await step(); }
  cities += decoder.decode();
  await pause();
  const base = parseGeoNames({ countryInfo, admin1Codes, admin2Codes });
  const parsed: ParsedGeoNames = { ...base, cities: [], skipped: { ...base.skipped } };
  let lineOffset = 0;
  for (const piece of linePieces(cities)) {
    await pause();
    const part = parseGeoNames({ countryInfo, admin1Codes: '', cities: piece, minCityPopulation: options.minCityPopulation });
    for (const city of part.cities) parsed.cities.push({ ...city, line: city.line + lineOffset });
    for (const key of Object.keys(parsed.skipped) as Array<keyof ParsedGeoNames['skipped']>) parsed.skipped[key] += part.skipped[key];
    lineOffset += (piece.match(/\n/g) || []).length;
  }
  return parsed;
}

export async function retainGeoNamesRevision(store: Store, input: { spec: WorldDatasetSpec; directory: string; manifest: DatasetManifest },
  options: { pause: () => Promise<void>; signal?: AbortSignal; minCityPopulation?: number; onSlice?: (step: string, counts: GeoNamesSeedCounts) => void }): Promise<GeoNamesRetention> {
  const { spec, manifest } = input;
  const revision = datasetRevision(store, spec, manifest);
  if (revision.withdrawn) return { status: 'withdrawn', datasetKey: revision.key };
  if (revision.complete) return { status: 'kept', replayed: true, complete: true, sourceId: String(revision.kept!.metadata!.originSourceId), datasetObjectId: revision.kept!.id, counts: null };
  const sourceId = ingestDatasetSource(store, spec, manifest, 'Countries, first- and second-level divisions and populated places with their registry parent codes.');
  await options.pause();

  const parsed = await readGeoNamesRevision(input.directory, options.pause, { minCityPopulation: options.minCityPopulation });
  const counts = await seedGeoNamesHierarchyInSlices(store as any, parsed, { sourceId, revision: manifest.revision, batch: 300, pause: options.pause, signal: options.signal, onSlice: options.onSlice, admitCity: admitGeoNamesCity,
    files: { 'countryInfo.txt': 'countryInfo.txt', 'admin1CodesASCII.txt': 'admin1CodesASCII.txt', 'admin2Codes.txt': 'admin2Codes.txt', 'cities.txt': 'cities500.zip/cities500.txt' } });
  if (!counts.complete) return { status: 'stopped', sourceId, counts };

  await options.pause();
  const admittedPlaces = parsed.cities.length - counts.notAdmitted;
  const coverage = { countries: parsed.countries.length, regions: parsed.regions.length, districts: parsed.districts.length, places: parsed.cities.length, placesAdmitted: admittedPlaces,
    admission: { rule: `population ${fmt(GEONAMES_ADMISSION.minPopulation)} or more, or a national or first-level capital`, ...GEONAMES_ADMISSION }, skipped: parsed.skipped,
    written: { countries: counts.countries, regions: counts.regions, districts: counts.districts, places: counts.cities, unchanged: counts.unchanged, withdrawn: counts.withdrawn },
    links: { linked: counts.linked, disputed: counts.disputed, unresolved: counts.unresolved, refused: counts.refused } };
  const description = `${spec.title}, revision ${manifest.revision}: ${fmt(coverage.countries)} countries, ${fmt(coverage.regions)} first-level and ${fmt(coverage.districts)} second-level divisions, `
    + `and ${fmt(coverage.places)} populated places of 500 people or more. Every division, and the ${fmt(admittedPlaces)} places with ${fmt(GEONAMES_ADMISSION.minPopulation)} people or more `
    + `or a capital, is its own place record with its registry parents; the other places stay in the retained file until something refers to them.`;
  const final = commitDatasetBatch(store, spec, manifest, sourceId, 'dataset', [datasetRevisionObject(spec, manifest, sourceId, { complete: true, description, coverage,
    geography: { precision: 'registry', levels: ['country', 'region', 'district', 'locality'] } })], []);
  const datasetObjectId = final.objects.find(entry => entry.clientRef === 'dataset')?.object.id;
  if (!datasetObjectId) throw Error('The GeoNames revision record was not admitted.');
  return { status: 'kept', replayed: false, complete: true, sourceId, datasetObjectId, counts };
}
