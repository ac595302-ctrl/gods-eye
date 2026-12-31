import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { COUNTRY_INDICATORS } from '../src/features/world-map/runtime/countryIndicators';
import { retainWorldBankRevision } from '../src/features/world-map/server/worldBankMemory';
import { parseGeoNames, seedGeoNamesHierarchy } from '../src/platform/memory/server/hierarchy/geonamesSeed';
import { canonicalObjectId } from '../src/platform/memory/server/identity/canonicalObjectId';

/** One country, one record, whichever registry writes first (coordinator, 27 Nov 2026: merge blocker). The World Bank
 * country list and the GeoNames importer run in both orders against isolated stores. The expected keys, identifiers,
 * labels and links are written out literally here, not computed by the code under test. Made-up figures; the codes
 * and GeoNames IDs are the registries' real ones. No network, no model. */

// GeoNames countryInfo.txt, admin1CodesASCII.txt and cities file format (CC BY 4.0), a four-country extract.
const countryInfo = ['#ISO\tISO3\tISO-Numeric\tfips\tCountry\tCapital\tArea\tPopulation\tContinent\ttld\tCurrencyCode\tCurrencyName\tPhone\tPostal\tRegex\tLanguages\tgeonameid\tneighbours\tEquivalentFipsCode',
  'US\tUSA\t840\tUS\tUnited States\tWashington\t9629091\t327167434\tNA\t.us\tUSD\tDollar\t1\t\t\ten-US\t6252001\t\t',
  'EG\tEGY\t818\tEG\tEgypt\tCairo\t1001450\t98423595\tAF\t.eg\tEGP\tPound\t20\t\t\tar-EG\t357994\t\t',
  'XK\tXKX\t0\tKV\tKosovo\tPristina\t10908\t1845300\tEU\t\tEUR\tEuro\t383\t\t\tsq\t831053\t\t'].join('\n');
const admin1 = ['US.TX\tTexas\tTexas\t4736286', 'EG.11\tCairo Governorate\tCairo Governorate\t360631'].join('\n');
const city = (id: string, name: string, cc: string, a1: string, pop: number) => [id, name, name, '', '30.0', '31.0', 'P', 'PPLA', cc, '', a1, '', '', '', String(pop), '', '0', 'UTC', '2026-10-01'].join('\t');
const cities = [city('4671654', 'Austin', 'US', 'TX', 961855), city('786714', 'Pristina', 'XK', '00', 161751)].join('\n');

// World Bank country list and indicator answers (format of api.worldbank.org/v2).
const wbCountry = (id: string, iso2: string, name: string, region: [string, string], income: [string, string]) => ({ id, iso2Code: iso2, name, capitalCity: 'Capital', latitude: '30.1', longitude: '31.2',
  region: { id: region[0], value: region[1] }, incomeLevel: { id: income[0], value: income[1] } });
const wbPlaces = JSON.stringify([{ page: 1, pages: 1 }, [
  wbCountry('USA', 'US', 'United States', ['NAC', 'North America'], ['HIC', 'High income']),
  wbCountry('EGY', 'EG', 'Egypt, Arab Rep.', ['MEA', 'Middle East & North Africa'], ['LMC', 'Lower middle income']),
  wbCountry('XKX', 'XK', 'Kosovo', ['ECS', 'Europe & Central Asia'], ['UMC', 'Upper middle income']),
  wbCountry('CHI', 'JG', 'Channel Islands', ['ECS', 'Europe & Central Asia'], ['HIC', 'High income']),
]]);
const wbValues = JSON.stringify([{ page: 1, pages: 1, lastupdated: '2026-11-11' }, [['USA', 1], ['EGY', 2], ['XKX', 3], ['CHI', 4]].map(([code, value]) => ({ countryiso3code: code, value, date: '2024' }))]);
const population = COUNTRY_INDICATORS.find(item => item.code === 'SP.POP.TOTL')!;
const noPause = async () => {};

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-country-identity-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');

async function run(order: 'world-bank-first' | 'geonames-first') {
  fs.mkdirSync(path.join(root, order));
  const store = new IntelRuntimeStore(path.join(root, order, 'memory.sqlite')) as any;
  try {
    const geonamesSource = store.ingestWorldMemoryPacket({ id: 'wm_geonames_extract', title: 'GeoNames extract', sourceApp: 'unified-memory', sourceKind: 'file_import', scopeKey: 'geonames',
      text: 'GeoNames countryInfo, admin1 and cities extract', sensitivity: 'public' }, { materializeCanonical: false }).source.id;
    const worldBank = () => retainWorldBankRevision(store, { indicator: population, valuesText: wbValues, placesText: wbPlaces, retrievedAt: '2026-11-20T10:00:00.000Z' }, noPause);
    const geonames = () => seedGeoNamesHierarchy(store, parseGeoNames({ countryInfo, admin1Codes: admin1, cities }), { sourceId: geonamesSource });
    let wb: any;
    if (order === 'world-bank-first') { wb = await worldBank(); geonames(); } else { geonames(); wb = await worldBank(); }
    const db = store.db;
    const live = (sql: string, ...args: unknown[]) => db.prepare(`SELECT id, canonical_key, display_label, aliases_json, identifiers_json FROM intel_world_memory_objects WHERE deleted_at IS NULL AND ${sql}`).all(...args) as any[];
    const byIdentifier = (key: string, value: string) => live(`json_extract(identifiers_json, '$.${key}') = ?`, value);
    const sourcesOf = (id: string) => (db.prepare('SELECT source_id FROM intel_world_memory_object_sources WHERE object_id = ?').all(id) as any[]).map(row => row.source_id).sort();
    const parents = (id: string) => store.readWorldMemoryHierarchyLinks(id, { direction: 'parents', limit: 20 }).links.map((link: any) => [link.scheme, link.parentLabel]).sort();

    // Exactly four country records: United States, Egypt, Kosovo, Channel Islands.
    assert.deepEqual(live("kind = 'location' AND subtype = 'country'").map(row => row.canonical_key).sort(),
      ['registry:country_user_assigned:XKX', 'registry:iso3166_1_alpha3:EGY', 'registry:iso3166_1_alpha3:USA', 'registry:worldbank:CHI'], order);

    // United States: one record found by either registry's ID, with both identifiers and both producers' links.
    const [us] = byIdentifier('iso3166_1_alpha3', 'USA');
    assert.equal(byIdentifier('iso3166_1_alpha3', 'USA').length, 1);
    assert.deepEqual(byIdentifier('geonames', '6252001').map(row => row.id), [us.id], `${order}: the GeoNames ID is on the same record`);
    assert.deepEqual(byIdentifier('worldbank', 'USA').map(row => row.id), [us.id], `${order}: the World Bank code is on the same record`);
    assert.equal(us.canonical_key, 'registry:iso3166_1_alpha3:USA');
    assert.equal(us.id, canonicalObjectId('registry:iso3166_1_alpha3:USA'), 'the record ID helper matches the store');
    assert.deepEqual(JSON.parse(us.identifiers_json), { geonames: '6252001', iso3166_1: 'US', iso3166_1_alpha3: 'USA', worldbank: 'USA' });
    assert.equal(us.display_label, 'United States');
    assert.deepEqual(sourcesOf(us.id), [geonamesSource, wb.sourceId].sort(), `${order}: both producers support the one record`);
    // GeoNames link: Texas is part of the United States. World Bank links: its groupings, and its figure.
    const texas = byIdentifier('geonames', '4736286');
    assert.equal(texas.length, 1); assert.equal(texas[0].canonical_key, 'registry:geonames:4736286', 'regions keep their GeoNames keys');
    assert.deepEqual(parents(texas[0].id), [['admin', 'United States']]);
    assert.deepEqual(parents(us.id), [['grouping', 'High income (World Bank income group)'], ['grouping', 'North America (World Bank region)']]);
    assert.equal(byIdentifier('geonames', '4671654').length, 1);
    assert.deepEqual(parents(byIdentifier('geonames', '4671654')[0].id), [['admin', 'Texas']]);
    const figure = db.prepare("SELECT target_object_id FROM intel_world_memory_relations WHERE relation_type = 'describes' AND deleted_at IS NULL AND json_extract(metadata_json, '$.describes.code') = 'USA'").all() as any[];
    assert.deepEqual(figure.map(row => row.target_object_id), [us.id], `${order}: the World Bank figure is on the one record`);

    // Egypt: the GeoNames name is the label in both orders; the World Bank name is kept as an alias. Never a name match.
    const [egypt] = byIdentifier('iso3166_1_alpha3', 'EGY');
    assert.equal(egypt.display_label, 'Egypt'); assert.deepEqual(JSON.parse(egypt.aliases_json), ['Egypt, Arab Rep.']);
    assert.deepEqual(byIdentifier('geonames', '357994').map(row => row.id), [egypt.id]);

    // Kosovo: a user-assigned code both registries use. One record, never presented as ISO.
    const kosovo = byIdentifier('country_user_assigned', 'XKX');
    assert.equal(kosovo.length, 1); assert.equal(kosovo[0].canonical_key, 'registry:country_user_assigned:XKX');
    assert.deepEqual(JSON.parse(kosovo[0].identifiers_json), { country_user_assigned: 'XKX', geonames: '831053', worldbank: 'XKX' });
    assert.deepEqual(parents(byIdentifier('geonames', '786714')[0].id), [['placement', 'Kosovo']], 'a city with no region code is placed in its country');

    // Channel Islands: no country code of any kind, so the World Bank key; GeoNames has no such record.
    const channel = byIdentifier('worldbank', 'CHI');
    assert.equal(channel.length, 1); assert.equal(channel[0].canonical_key, 'registry:worldbank:CHI');
    assert.deepEqual(JSON.parse(channel[0].identifiers_json), { worldbank: 'CHI' });

    // A later claim that names the country by its GeoNames ID resolves to the same record.
    const district = store.upsertWorldMemoryObject({ canonicalKey: 'test:district', kind: 'location', subtype: 'region', displayLabel: 'Test district', sensitivity: 'public' }, { sourceId: geonamesSource });
    const [claim] = store.linkAdmittedWorldMemoryHierarchy([{ childId: district.id, parent: { identifier: { namespace: 'geonames', value: '6252001' } }, scheme: 'placement', sourceId: geonamesSource, basis: 'registry' }]);
    assert.equal(claim.status, 'linked'); assert.equal(claim.parentId, us.id);

    // Running both producers again changes nothing.
    geonames(); await worldBank();
    assert.equal(live("kind = 'location' AND subtype = 'country'").length, 4);
    assert.equal(byIdentifier('iso3166_1_alpha3', 'USA').length, 1);
    return { us: JSON.parse(us.identifiers_json), egypt: egypt.display_label };
  } finally { store.close(); }
}

try {
  const worldBankFirst = await run('world-bank-first');
  const geoNamesFirst = await run('geonames-first');
  assert.deepEqual(worldBankFirst, geoNamesFirst, 'both orders give the same record');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
console.log('Country identity: one record per country in either order, with both registries\' identifiers and links; Kosovo shared, Channel Islands registry-keyed. No network.');
