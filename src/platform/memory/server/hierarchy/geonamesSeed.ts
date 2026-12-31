import { registryCanonicalKey, type HierarchyClaim, type HierarchyClaimOutcome } from './admissionLinker';
import { canonicalObjectId } from '../identity/canonicalObjectId';
import { countryCanonicalKey, countryCode, countryCodeIdentifiers } from '../../../../shared/countryIdentity';
import { SliceSizer } from '../sliceSizer';
import { datasetOfSource } from '../storage/datasetVersionSupport';

/** Country → first-level region → second-level district → populated place, from GeoNames registry files (CC BY 4.0,
 * https://www.geonames.org/). Input is the text of countryInfo.txt, admin1CodesASCII.txt, optionally admin2Codes.txt and
 * optionally a cities file (cities500/1000/5000/15000). Each place becomes its own record.
 *
 * - A country is keyed by its ISO 3166-1 alpha-3 code (shared/countryIdentity.ts), so the World Bank list and this
 *   importer write one record per country in either order; its GeoNames ID is an identifier on that record.
 * - Regions, districts and places are keyed by their GeoNames ID (`registry:geonames:<id>`).
 * - Parents come from the registry's own codes, never from names (hierarchy contract, section 2):
 *   region `part_of` country; district `part_of` region; place `part_of` region; place `located_within` its district
 *   (a city can spread over several districts, so that link is a placement, not the administrative parent).
 *   A record whose first-level code is missing or unknown is placed within its country (`placement`), so the
 *   administrative tree is never padded with a guessed level.
 * - A place the operator deleted is not brought back. A place whose registry values are unchanged since the last
 *   import is not written again (`metadata.registryFingerprint`), in a rerun and in a newer version of the files alike:
 *   it keeps the version that last changed it. Until 20 Dec 2026 the version itself counted as a change, so each weekly
 *   version wrote all 87,000 places and 116,000 parent links again (about 260 MB) for some 130 places that had changed.
 * Running this against the operator profile is a bulk admission that needs the owner's approval (given 27 Nov 2026
 * for the approved GeoNames files); tests use small fixtures. */

export interface GeoNamesCountry { geonameId: string; iso2: string; iso3: string; name: string; continent: string; population: number | null; line: number }
export interface GeoNamesRegion { geonameId: string; code: string; iso2: string; name: string; asciiName: string; line: number }
export interface GeoNamesDistrict { geonameId: string; code: string; iso2: string; admin1: string; name: string; asciiName: string; line: number }
export interface GeoNamesCity { geonameId: string; name: string; asciiName: string; iso2: string; admin1: string; admin2: string; featureCode: string; lat: number; lng: number; population: number | null; line: number }

export interface ParsedGeoNames {
  countries: GeoNamesCountry[]; regions: GeoNamesRegion[]; districts: GeoNamesDistrict[]; cities: GeoNamesCity[];
  skipped: { citiesBelowPopulation: number; citiesOutsideCountries: number; malformed: number };
}

export function parseGeoNames(input: { countryInfo: string; admin1Codes: string; admin2Codes?: string; cities?: string; countries?: string[]; minCityPopulation?: number }): ParsedGeoNames {
  const keep = input.countries?.length ? new Set(input.countries.map(code => code.toUpperCase())) : null;
  const skipped = { citiesBelowPopulation: 0, citiesOutsideCountries: 0, malformed: 0 };
  const lines = (text: string) => text.split(/\r?\n/).map((line, index) => ({ line, number: index + 1 })).filter(entry => entry.line && !entry.line.startsWith('#'));
  const countries: GeoNamesCountry[] = [];
  for (const { line, number } of lines(input.countryInfo)) {
    const f = line.split('\t');
    if (f.length < 17 || !/^[A-Z]{2}$/.test(f[0]) || !/^\d+$/.test(f[16] || '')) continue;
    if (keep && !keep.has(f[0])) continue;
    countries.push({ geonameId: f[16], iso2: f[0], iso3: f[1], name: f[4], continent: f[8], population: /^\d+$/.test(f[7]) ? Number(f[7]) : null, line: number });
  }
  const countryCodes = new Set(countries.map(country => country.iso2));
  const regions: GeoNamesRegion[] = [];
  for (const { line, number } of lines(input.admin1Codes)) {
    const f = line.split('\t');
    const match = /^([A-Z]{2})\.([A-Za-z0-9]+)$/.exec(f[0] || '');
    if (!match || !/^\d+$/.test(f[3] || '') || !countryCodes.has(match[1])) continue;
    regions.push({ geonameId: f[3], code: f[0], iso2: match[1], name: f[1], asciiName: f[2], line: number });
  }
  const districts: GeoNamesDistrict[] = [];
  for (const { line, number } of lines(input.admin2Codes || '')) {
    const f = line.split('\t');
    const match = /^([A-Z]{2})\.([A-Za-z0-9]+)\.([A-Za-z0-9]+)$/.exec(f[0] || '');
    if (!match || !/^\d+$/.test(f[3] || '') || !countryCodes.has(match[1]) || !f[1]) continue;
    districts.push({ geonameId: f[3], code: f[0], iso2: match[1], admin1: match[2], name: f[1], asciiName: f[2] || f[1], line: number });
  }
  const minimum = Math.max(0, Number(input.minCityPopulation) || 0);
  const cities: GeoNamesCity[] = [];
  for (const { line, number } of lines(input.cities || '')) {
    const f = line.split('\t');
    if (f.length < 15 || !/^\d+$/.test(f[0]) || f[6] !== 'P' || !f[1]) { skipped.malformed += 1; continue; }
    if (!countryCodes.has(f[8])) { skipped.citiesOutsideCountries += 1; continue; }
    const population = /^\d+$/.test(f[14]) ? Number(f[14]) : null;
    if (minimum && (population ?? 0) < minimum) { skipped.citiesBelowPopulation += 1; continue; }
    const lat = Number(f[4]), lng = Number(f[5]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) { skipped.malformed += 1; continue; }
    cities.push({ geonameId: f[0], name: f[1], asciiName: f[2], iso2: f[8], admin1: f[10] || '', admin2: f[11] || '', featureCode: f[7], lat, lng, population, line: number });
  }
  return { countries, regions, districts, cities, skipped };
}

type PlaceInput = Record<string, unknown> & { canonicalKey: string; kind: 'location'; displayLabel: string };
export interface GeoNamesSeedStore {
  upsertWorldMemoryObject(input: Record<string, unknown>, options?: { sourceId?: string }): { id: string };
  /** Optional: several records in one transaction. Without it, records are written one at a time. */
  upsertWorldMemoryObjects?(inputs: Record<string, unknown>[], options?: { sourceId?: string }): Array<{ id: string }>;
  getWorldMemoryObject(objectId: string, includeDeleted?: boolean): { id: string; displayLabel: string; deletedAt?: string | null; metadata?: Record<string, unknown> } | null;
  linkAdmittedWorldMemoryHierarchy(claims: HierarchyClaim[]): HierarchyClaimOutcome[];
  /** Optional: one transaction around a slice's records and their links, so an interrupted import never leaves a
   * written record without its parent link (a rerun would skip it as unchanged). */
  inWorldMemoryTransaction?<T>(work: () => T): T;
}

export interface GeoNamesSeedCounts {
  countries: number; regions: number; districts: number; cities: number; unchanged: number; withdrawn: number;
  /** Populated places the `admitCity` rule left in the registry file (still resolvable on demand). */
  notAdmitted: number;
  linked: number; disputed: number; unresolved: number; refused: number;
}

export interface GeoNamesSeedOptions {
  sourceId: string;
  /** Names of the files as retained, for each record's registry line. */
  files?: Record<string, string>;
  /** Registry revision; names sort by date. Kept in each record's fingerprint as the version that last changed the record. */
  revision?: string;
  /** Largest slice (records per transaction, default 400). The slice follows `targetMs` below that. */
  batch?: number;
  /** Time target per slice in milliseconds (default 40); see sliceSizer.ts. */
  targetMs?: number;
  /** Which populated places become records now (default: all). The others stay in the retained file. */
  admitCity?: (city: GeoNamesCity) => boolean;
}

const fmt = (value: number) => value.toLocaleString('en-US');

/** The import as steps: each `yield` ends one transaction, so a caller can wait for foreground work between slices. */
function* seedSteps(store: GeoNamesSeedStore, parsed: ParsedGeoNames, input: GeoNamesSeedOptions, counts: GeoNamesSeedCounts): Generator<string, void> {
  const file = (name: string) => input.files?.[name] || name;
  const sizer = new SliceSizer({ start: 8, max: Math.max(1, Math.min(2_000, input.batch || 400)), targetMs: input.targetMs ?? 40 });
  const revision = input.revision || '', dataset = datasetOfSource(input.sourceId);
  const tally = (outcomes: HierarchyClaimOutcome[]) => outcomes.forEach(outcome => { counts[outcome.status] += 1; });
  const ids = new Map<string, string>();
  const countryByIso = new Map(parsed.countries.map(country => [country.iso2, country]));
  const countryName = (iso2: string) => countryByIso.get(iso2)?.name || iso2;
  const regionByCode = new Map(parsed.regions.map(region => [region.code, region]));
  const districtByCode = new Map(parsed.districts.map(district => [district.code, district]));

  const record = (geonameId: string, subtype: string, label: string, description: string, identifiers: Record<string, string>, metadata: Record<string, unknown>,
    canonicalKey = registryCanonicalKey('geonames', geonameId), aliases: string[] = []): PlaceInput => ({
    canonicalKey, kind: 'location', subtype, displayLabel: label, description, aliases, identifiers: { geonames: geonameId, ...identifiers }, sensitivity: 'public', epistemicClass: 'registry_record',
    metadata: { registry: 'geonames', registryLicence: 'CC BY 4.0', ...metadata } });
  /** The version that last wrote each record, by GeoNames ID. */
  const writtenIn = new Map<string, string>();
  /** A record is current when this version wrote it already, or when an earlier one wrote the same values and its parents
   * have not been written since: a division with a new name or code is in the text and the parent link of its places. */
  const isCurrent = (existing: { description?: string | null; metadata?: Record<string, unknown> | null }, fingerprint: string, place: PlaceInput, parents: Array<string | undefined>) => {
    const stored = existing.metadata?.registryFingerprint;
    if (stored === fingerprint) return true;
    let version: unknown, values: unknown[];
    try { [version, ...values] = JSON.parse(String(stored)) as unknown[]; } catch { return false; }
    if (typeof version !== 'string' || JSON.stringify([revision, ...values]) !== fingerprint) return false;
    // Text of another origin (the operator's, another dataset's) is not this import's to change.
    const ownText = existing.metadata?.descriptionBasis !== 'operator' && (existing.metadata?.descriptionSourceId === input.sourceId || (dataset !== null && datasetOfSource(existing.metadata?.descriptionSourceId) === dataset));
    if (ownText && place.description !== undefined && place.description !== existing.description) return false;
    if ((place.metadata as Record<string, unknown>).asciiName !== existing.metadata?.asciiName) return false;
    return parents.every(parent => !parent || (writtenIn.get(parent) ?? '') <= (version as string));
  };
  const versionOf = (stored: unknown) => { try { return String((JSON.parse(String(stored)) as unknown[])[0]); } catch { return ''; } };
  /** Writes the records that changed in one transaction; returns the ID of every live record (written or unchanged). */
  const write = (entries: Array<{ geonameId: string; place: PlaceInput; fingerprint: string; parents: Array<string | undefined> }>) => {
    const pending: typeof entries = [];
    for (const entry of entries) {
      const existing = store.getWorldMemoryObject(canonicalObjectId(entry.place.canonicalKey), true);
      if (existing?.deletedAt) { counts.withdrawn += 1; continue; }
      if (existing && isCurrent(existing, entry.fingerprint, entry.place, entry.parents)) {
        ids.set(entry.geonameId, existing.id); writtenIn.set(entry.geonameId, versionOf(existing.metadata?.registryFingerprint)); counts.unchanged += 1; continue;
      }
      (entry.place.metadata as Record<string, unknown>).registryFingerprint = entry.fingerprint;
      pending.push(entry);
    }
    const written = store.upsertWorldMemoryObjects ? store.upsertWorldMemoryObjects(pending.map(entry => entry.place), { sourceId: input.sourceId })
      : pending.map(entry => store.upsertWorldMemoryObject(entry.place, { sourceId: input.sourceId }));
    written.forEach((object, index) => { ids.set(pending[index].geonameId, object.id); writtenIn.set(pending[index].geonameId, revision); });
    return new Set(pending.map(entry => entry.geonameId));
  };
  const fingerprint = (...parts: unknown[]) => JSON.stringify([revision, ...parts]);
  const atomically = <T>(work: () => T): T => store.inWorldMemoryTransaction ? store.inWorldMemoryTransaction(work) : work();

  const writeCountry = (country: GeoNamesCountry) => {
    // One record per country across registries: the ISO key. A record another registry admitted first keeps its own
    // name as an alias when GeoNames names it differently; a country the operator deleted is not brought back.
    const code = countryCode({ alpha3: country.iso3, registry: 'geonames', code: country.geonameId }), key = countryCanonicalKey(code);
    const existing = store.getWorldMemoryObject(canonicalObjectId(key), true);
    if (existing?.deletedAt) { counts.withdrawn += 1; return; }
    const print = fingerprint(country.name, country.iso3, country.continent, country.population);
    const place = { ...record(country.geonameId, 'country', country.name, '', countryCodeIdentifiers(code, country.iso2),
      { level: 'country', continentCode: country.continent, registryLine: { file: file('countryInfo.txt'), line: country.line }, registryFingerprint: print },
      key, existing && existing.displayLabel !== country.name ? [existing.displayLabel] : []), description: undefined };
    if (existing && isCurrent(existing, print, place, [])) { ids.set(country.geonameId, existing.id); counts.unchanged += 1; return; }
    ids.set(country.geonameId, store.upsertWorldMemoryObject(place, { sourceId: input.sourceId }).id);
    counts.countries += 1;
  };
  for (let start = 0; start < parsed.countries.length;) {
    start += sizer.take(parsed.countries, start, slice => atomically(() => slice.forEach(writeCountry)));
    yield 'countries';
  }

  // A country is the parent by its record ID; one that is not in Memory stays an unresolved candidate by its code.
  const countryParent = (iso2: string): HierarchyClaim['parent'] => {
    const country = countryByIso.get(iso2)!, id = ids.get(country.geonameId);
    if (id) return { objectId: id };
    const code = countryCode({ alpha3: country.iso3, registry: 'geonames', code: country.geonameId });
    return { identifier: code.kind === 'registry' ? { namespace: 'geonames', value: country.geonameId }
      : { namespace: code.kind === 'iso' ? 'iso3166_1_alpha3' : 'country_user_assigned', value: code.alpha3 } };
  };
  const parentById = (geonameId: string): HierarchyClaim['parent'] => {
    const id = ids.get(geonameId);
    return id ? { objectId: id } : { identifier: { namespace: 'geonames', value: geonameId } };
  };
  const link = (claims: HierarchyClaim[]) => { for (let index = 0; index < claims.length; index += 500) tally(store.linkAdmittedWorldMemoryHierarchy(claims.slice(index, index + 500))); };

  for (let start = 0; start < parsed.regions.length;) {
    start += sizer.take(parsed.regions, start, slice => atomically(() => {
    const changed = write(slice.map(region => ({ geonameId: region.geonameId, parents: [], fingerprint: fingerprint(region.name, region.code),
      place: record(region.geonameId, 'region', region.name, `${region.name}: a first-level administrative division of ${countryName(region.iso2)} (GeoNames ${region.geonameId}).`,
        { geonamesAdmin1: region.code }, { level: 'region', asciiName: region.asciiName, registryLine: { file: file('admin1CodesASCII.txt'), line: region.line } }) })));
    counts.regions += changed.size;
    link(slice.filter(region => changed.has(region.geonameId) && ids.has(region.geonameId)).map(region => ({ childId: ids.get(region.geonameId)!, parent: countryParent(region.iso2), scheme: 'admin',
      sourceId: input.sourceId, basis: 'registry' as const, level: 'region', evidence: [{ registry: 'geonames', file: file('admin1CodesASCII.txt'), line: region.line, code: region.code }],
      registryRecord: { namespace: 'geonames', child: region.geonameId, parentCountry: region.iso2 } })));
    }));
    yield 'regions';
  }

  for (let start = 0; start < parsed.districts.length;) {
    start += sizer.take(parsed.districts, start, slice => atomically(() => {
    const changed = write(slice.map(district => {
      const region = regionByCode.get(`${district.iso2}.${district.admin1}`);
      const within = region ? `${region.name}, ${countryName(district.iso2)}` : countryName(district.iso2);
      return { geonameId: district.geonameId, parents: [region?.geonameId], fingerprint: fingerprint(district.name, district.code),
        place: record(district.geonameId, 'district', district.name, `${district.name}: a second-level administrative division in ${within} (GeoNames ${district.geonameId}).`,
          { geonamesAdmin2: district.code }, { level: 'district', asciiName: district.asciiName, registryLine: { file: file('admin2Codes.txt'), line: district.line } }) };
    }));
    counts.districts += changed.size;
    link(slice.filter(district => changed.has(district.geonameId) && ids.has(district.geonameId)).map(district => {
      const region = regionByCode.get(`${district.iso2}.${district.admin1}`);
      const evidence = [{ registry: 'geonames', file: file('admin2Codes.txt'), line: district.line, code: district.code }];
      return region
        ? { childId: ids.get(district.geonameId)!, parent: parentById(region.geonameId), scheme: 'admin', sourceId: input.sourceId, basis: 'registry' as const, level: 'district', evidence,
            registryRecord: { namespace: 'geonames', child: district.geonameId, parentAdmin1: region.code } }
        : { childId: ids.get(district.geonameId)!, parent: countryParent(district.iso2), scheme: 'placement', sourceId: input.sourceId, basis: 'registry' as const, level: 'district', evidence,
            registryRecord: { namespace: 'geonames', child: district.geonameId, parentCountry: district.iso2, admin1Unknown: true } };
    }));
    }));
    yield 'districts';
  }

  const citiesFile = file('cities.txt');
  const admitted = input.admitCity ? parsed.cities.filter(input.admitCity) : parsed.cities;
  counts.notAdmitted = parsed.cities.length - admitted.length;
  for (let start = 0; start < admitted.length;) {
    start += sizer.take(admitted, start, slice => atomically(() => {
    const changed = write(slice.map(city => {
      const region = city.admin1 && city.admin1 !== '00' ? regionByCode.get(`${city.iso2}.${city.admin1}`) : undefined;
      const district = region && city.admin2 ? districtByCode.get(`${region.code}.${city.admin2}`) : undefined;
      const within = [region?.name, countryName(city.iso2)].filter(Boolean).join(', ');
      return { geonameId: city.geonameId, parents: [region?.geonameId, district?.geonameId], fingerprint: fingerprint(city.name, city.iso2, city.admin1, city.admin2, city.featureCode, city.population, city.lat, city.lng),
        place: record(city.geonameId, 'locality', city.name,
          `${city.name}: a populated place in ${within}${city.population ? `; population ${fmt(city.population)} as listed by GeoNames` : ''} (GeoNames ${city.geonameId}).`, {},
          { level: 'locality', asciiName: city.asciiName, featureCode: city.featureCode, lat: city.lat, lng: city.lng, population: city.population, registryLine: { file: citiesFile, line: city.line } }) };
    }));
    counts.cities += changed.size;
    const claims: HierarchyClaim[] = [];
    for (const city of slice) {
      const childId = ids.get(city.geonameId);
      if (!childId || !changed.has(city.geonameId)) continue;
      const region = city.admin1 && city.admin1 !== '00' ? regionByCode.get(`${city.iso2}.${city.admin1}`) : undefined;
      const district = region && city.admin2 ? districtByCode.get(`${region.code}.${city.admin2}`) : undefined;
      const evidence = [{ registry: 'geonames', file: citiesFile, line: city.line, countryCode: city.iso2, admin1Code: city.admin1 || null, admin2Code: city.admin2 || null }];
      claims.push(region
        ? { childId, parent: parentById(region.geonameId), scheme: 'admin', sourceId: input.sourceId, basis: 'registry', level: 'locality', evidence,
            registryRecord: { namespace: 'geonames', child: city.geonameId, parentAdmin1: region.code } }
        : { childId, parent: countryParent(city.iso2), scheme: 'placement', sourceId: input.sourceId, basis: 'registry',
            level: 'locality', evidence, registryRecord: { namespace: 'geonames', child: city.geonameId, parentCountry: city.iso2, admin1Unknown: true } });
      // The registry names one district per place (the one its point lies in): a placement, since a city can spread
      // over several districts.
      if (district) claims.push({ childId, parent: parentById(district.geonameId), scheme: 'placement', sourceId: input.sourceId, basis: 'registry', level: 'locality', evidence,
        registryRecord: { namespace: 'geonames', child: city.geonameId, district: district.code } });
    }
    link(claims);
    }));
    yield 'cities';
  }
}

const emptyCounts = (): GeoNamesSeedCounts => ({ countries: 0, regions: 0, districts: 0, cities: 0, unchanged: 0, withdrawn: 0, notAdmitted: 0, linked: 0, disputed: 0, unresolved: 0, refused: 0 });

/** The whole import at once (fixtures and tests). */
export function seedGeoNamesHierarchy(store: GeoNamesSeedStore, parsed: ParsedGeoNames, input: GeoNamesSeedOptions) {
  const counts = emptyCounts();
  for (const _step of seedSteps(store, parsed, input, counts)) { /* one transaction per step */ }
  return counts;
}

/** The import in slices of `batch` records: between slices it waits for `pause` (foreground requests first) and stops
 * at `signal`. A stopped import is safe to rerun: finished records are skipped by their fingerprint. */
export async function seedGeoNamesHierarchyInSlices(store: GeoNamesSeedStore, parsed: ParsedGeoNames, input: GeoNamesSeedOptions & {
  pause?: () => Promise<void>; signal?: AbortSignal; onSlice?: (step: string, counts: GeoNamesSeedCounts) => void;
}) {
  const counts = emptyCounts();
  for (const step of seedSteps(store, parsed, input, counts)) {
    input.onSlice?.(step, counts);
    if (input.signal?.aborted) return { ...counts, complete: false as const };
    await (input.pause?.() ?? Promise.resolve());
  }
  return { ...counts, complete: true as const };
}
