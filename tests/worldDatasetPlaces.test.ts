import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseGeoNames, seedGeoNamesHierarchyInSlices } from '../src/platform/memory/server/hierarchy/geonamesSeed';
import { canonicalObjectId } from '../src/platform/memory/server/identity/canonicalObjectId';
import { admitGeoNamesCity } from '../src/features/world-map/server/datasets/geonamesIntake';
import { airportRule, createPlaceResolver, retainPointDataset } from '../src/features/world-map/server/datasets/placeFigures';
import { retainNaturalEarthRevision } from '../src/features/world-map/server/datasets/naturalEarthIntake';
import { worldDataset } from '../src/features/world-map/server/datasets/catalog';
import type { Outline } from '../src/features/world-map/server/datasets/naturalEarth';
import type { PointLayer } from '../src/features/world-map/server/datasets/pointLayers';
import { readWorldPlace } from '../src/features/world-map/server/worldPlaceRoutes';

/** "U.S. data feeding United States and Texas" (owner, 27 Nov 2026), end to end on an isolated store with GeoNames
 * registry rows and made-up figures: United States → Texas → Travis County, Austin placed in Travis County; Natural
 * Earth codes on Texas; airport counts attached to Texas and to the United States, never copied between them; the
 * place view reads them; a rerun writes nothing; a deleted place is not brought back. Real GeoNames IDs and codes,
 * literal expectations. No network, no model. */

const countryInfo = ['US\tUSA\t840\tUS\tUnited States\tWashington\t9629091\t327167434\tNA\t.us\tUSD\tDollar\t1\t\t\ten-US\t6252001\t\t'].join('\n');
const admin1 = 'US.TX\tTexas\tTexas\t4736286\nUS.CA\tCalifornia\tCalifornia\t5332921';
const admin2 = 'US.TX.453\tTravis County\tTravis County\t4736529\nUS.TX.201\tHarris County\tHarris County\t4697116';
const city = (id: string, name: string, a1: string, a2: string, pop: number, code = 'PPL') => [id, name, name, '', '30.27', '-97.74', 'P', code, 'US', '', a1, a2, '', '', String(pop), '', '0', 'America/Chicago', '2026-10-01'].join('\t');
const cities = [city('4671654', 'Austin', 'TX', '453', 961855, 'PPLA'), city('4691585', 'Garfield', 'TX', '453', 1698), city('5368361', 'Los Angeles', 'CA', '', 3898747)].join('\n');
const pause = async () => {};

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-world-places-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const store = new IntelRuntimeStore(path.join(root, 'memory.sqlite')) as any;
try {
  const source = store.ingestWorldMemoryPacket({ id: 'wm_geonames_test', title: 'GeoNames extract', sourceApp: 'world-map', sourceKind: 'dataset_import', scopeKey: 'geonames',
    text: 'GeoNames test extract', sensitivity: 'public' }, { materializeCanonical: false }).source.id;
  const parsed = parseGeoNames({ countryInfo, admin1Codes: admin1, admin2Codes: admin2, cities });
  assert.deepEqual([parsed.countries.length, parsed.regions.length, parsed.districts.length, parsed.cities.length], [1, 2, 2, 3]);
  const counts = await seedGeoNamesHierarchyInSlices(store, parsed, { sourceId: source, revision: '2026-11-27', pause, admitCity: admitGeoNamesCity, batch: 2 });
  assert.equal(counts.complete, true);
  assert.deepEqual([counts.countries, counts.regions, counts.districts, counts.cities, counts.notAdmitted], [1, 2, 2, 2, 1], 'Garfield (1,698 people, not a capital) stays in the file');
  const id = (geonameId: string) => canonicalObjectId(`registry:geonames:${geonameId}`);
  const usa = canonicalObjectId('registry:iso3166_1_alpha3:USA'), texas = id('4736286'), travis = id('4736529'), austin = id('4671654'), losAngeles = id('5368361');
  const parents = (objectId: string) => store.readWorldMemoryHierarchyLinks(objectId, { direction: 'parents', limit: 10 }).links.map((link: any) => [link.scheme, link.parentId]).sort();
  assert.deepEqual(parents(texas), [['admin', usa]]);
  assert.deepEqual(parents(travis), [['admin', texas]], 'a county is part of its state');
  assert.deepEqual(parents(austin), [['admin', texas], ['placement', travis]].sort(), 'a city is part of its state and placed in the county its point lies in');
  assert.deepEqual(parents(losAngeles), [['admin', id('5332921')]], 'no district code: no county link, never a guessed one');
  assert.equal(store.getWorldMemoryObject(id('4691585')), null);
  assert.match(store.getWorldMemoryObject(travis).description, /second-level administrative division in Texas, United States/);

  // Natural Earth codes on Texas, joined by its GeoNames ID; an outline without one is counted, not matched by name.
  const square = (west: number, south: number): Float64Array => new Float64Array([west, south, west + 2, south, west + 2, south + 2, west, south + 2, west, south]);
  const outline = (over: Partial<Outline>): Outline => ({ id: 'x', level: 'region', name: 'x', countryIso3: 'USA', iso3166_2: null, geonamesId: null, wikidata: null, type: null, label: null, areaKm2: null, bbox: [0, 0, 0, 0], rings: [], ...over });
  const regions = [outline({ id: 'ne-admin1:USA-3536', name: 'Texas', iso3166_2: 'US-TX', geonamesId: '4736286', wikidata: 'Q1439', type: 'State', bbox: [-100, 30, -98, 32], rings: [square(-100, 30)] }),
    outline({ id: 'ne-admin1:none', name: 'Nameless', bbox: [-90, 30, -88, 32], rings: [square(-90, 30)] })];
  const countries = [outline({ id: 'ne-admin0:USA', level: 'country', name: 'United States of America', wikidata: 'Q30', bbox: [-110, 20, -80, 40], rings: [new Float64Array([-110, 20, -80, 20, -80, 40, -110, 40, -110, 20])] })];
  const manifest = (datasetId: string) => ({ contract: 'world-dataset-files/v1' as const, datasetId, revision: '2026-11-27-aaaaaaaaaaaa', fetchedAt: '2026-11-27T12:00:00.000Z', publishedAt: null,
    files: [{ name: 'f', url: 'https://example.test/f', bytes: 1, sha256: '0'.repeat(64), lastModified: null, etag: null }] });
  const ne = await retainNaturalEarthRevision(store, { spec: worldDataset('naturalearth-admin')!, manifest: manifest('naturalearth-admin'), countries, regions }, pause);
  assert.equal(ne.status, 'kept');
  assert.deepEqual([(ne as any).coverage.regionsMatched, (ne as any).coverage.regionsWithoutGeoNamesId, (ne as any).coverage.countriesMatched], [1, 1, 1]);
  const texasRecord = store.getWorldMemoryObject(texas);
  assert.deepEqual([texasRecord.displayLabel, texasRecord.identifiers.iso3166_2, texasRecord.identifiers.wikidata, texasRecord.identifiers.geonames], ['Texas', 'US-TX', 'Q1439', '4736286'], 'codes added, label kept');

  // Airports: two in Texas by the publisher's region code, one in Texas by position only, one at sea.
  const layer: PointLayer = { id: 'airports', datasetId: 'ourairports', revision: 'r1', count: 4, unplaced: 0,
    lng: new Float32Array([-99, -99.5, -98.5, -60]), lat: new Float32Array([31, 30.5, 31.5, 10]), kind: new Uint8Array([0, 1, 1, 1]), kinds: ['large_airport', 'small_airport'],
    size: new Float32Array([4, 2, 2, 2]), sizeUnit: 'rank', year: new Int16Array(4), ids: ['a', 'b', 'c', 'd'], labels: ['A', 'B', 'C', 'D'], country: ['US', 'US', '', ''], region: ['US-TX', 'US-TX', null, null], detail: {} };
  const resolver = createPlaceResolver(store, countries, regions, countryInfo);
  const kept = await retainPointDataset(store, { spec: worldDataset('ourairports')!, manifest: manifest('ourairports'), layer, rule: airportRule(), resolver }, pause);
  assert.equal(kept.status, 'kept');
  assert.deepEqual([(kept as any).places, (kept as any).unplaced], [2, { country: 1, region: 1 }], 'Texas and the United States; the point at sea is unplaced at both levels');
  const figures = (objectId: string) => readWorldPlace(store, objectId)!.figures.filter(figure => figure.basis === 'calculation').map(figure => [figure.measure, figure.value]);
  assert.deepEqual(figures(texas), [['airports.all', 3], ['airports.large_airport', 1], ['airports.small_airport', 2]]);
  assert.deepEqual(figures(usa), [['airports.all', 3], ['airports.large_airport', 1], ['airports.small_airport', 2]], 'the country counts its own rows; nothing is summed from Texas');
  assert.deepEqual(figures(travis), [], 'a county gets no copy of its state\'s figures');
  const view = readWorldPlace(store, texas)!;
  assert.deepEqual(view.parents.map(parent => parent.label), ['United States']);
  assert.ok(view.children.items.some(child => child.label === 'Travis County'));
  // A rerun writes nothing; a deleted place is not brought back.
  const replay = await retainPointDataset(store, { spec: worldDataset('ourairports')!, manifest: manifest('ourairports'), layer, rule: airportRule(), resolver }, pause);
  assert.equal((replay as any).replayed, true);
  const again = await seedGeoNamesHierarchyInSlices(store, parsed, { sourceId: source, revision: '2026-11-27', pause, admitCity: admitGeoNamesCity });
  assert.deepEqual([again.countries, again.regions, again.districts, again.cities, again.unchanged, again.linked], [0, 0, 0, 0, 7, 0]);
  store.deleteWorldMemoryObject(travis, { reason: 'test' });
  const afterDelete = await seedGeoNamesHierarchyInSlices(store, parsed, { sourceId: source, revision: '2026-11-28', pause, admitCity: admitGeoNamesCity });
  assert.equal(afterDelete.withdrawn, 1);
  assert.equal(store.getWorldMemoryObject(travis), null, 'the deleted county stays deleted');
  console.log('World dataset places: country, state, county and city with registry parents; codes and per-place figures on the record they describe; reruns write nothing; deletions hold.');
} finally { store.close(); fs.rmSync(root, { recursive: true, force: true }); }
