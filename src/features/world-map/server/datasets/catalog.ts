/** Registry and publisher datasets the World Map takes in (owner approval, 27 Nov 2026: "I approve the plan", for the
 * A1-A8 list in `out/world-model/DATASETS.md`, with population "if feasible"). Each entry names its publisher, its
 * licence as the publisher states it, the exact files and a size cap. Nothing outside this list is fetched, and a
 * dataset is fetched only while dataset intake is on (`datasetStore.ts`).
 *
 * `licenceSeen` records how the licence was established: `seen` = wording read on the publisher's page on the date
 * given; `check` = from the publisher's general statement, still to be read word for word. Both are kept on the
 * dataset-revision record so an export carries them. */

export type WorldDatasetId = 'geonames' | 'naturalearth-admin' | 'ourairports' | 'wri-power-plants' | 'ucdp-ged' | 'kontur-population' | 'wikidata-places' | 'submarine-cables' | 'tectonic-plates';

export interface WorldDatasetFile { name: string; url: string; maxBytes: number }
export interface WorldDatasetSpec {
  id: WorldDatasetId;
  title: string;
  publisher: string;
  publisherUrl: string;
  licence: string;
  licenceUrl: string;
  licenceSeen: { how: 'seen' | 'check'; on: string; note?: string };
  attribution: string;
  files: WorldDatasetFile[];
  /** How often to ask the publisher whether the files changed (HEAD request; nothing is downloaded when unchanged). */
  recheckDays: number;
  /** What the dataset contributes, in plain words. */
  gives: string;
}

const MB = 1024 * 1024;

export const WORLD_DATASETS: readonly WorldDatasetSpec[] = [
  { id: 'geonames', title: 'GeoNames places and administrative divisions', publisher: 'GeoNames', publisherUrl: 'https://www.geonames.org/',
    licence: 'CC-BY-4.0', licenceUrl: 'https://creativecommons.org/licenses/by/4.0/', licenceSeen: { how: 'seen', on: '2026-11-27' },
    attribution: 'GeoNames (geonames.org), CC BY 4.0',
    files: [
      { name: 'countryInfo.txt', url: 'https://download.geonames.org/export/dump/countryInfo.txt', maxBytes: 1 * MB },
      { name: 'admin1CodesASCII.txt', url: 'https://download.geonames.org/export/dump/admin1CodesASCII.txt', maxBytes: 4 * MB },
      { name: 'admin2Codes.txt', url: 'https://download.geonames.org/export/dump/admin2Codes.txt', maxBytes: 12 * MB },
      { name: 'cities500.zip', url: 'https://download.geonames.org/export/dump/cities500.zip', maxBytes: 40 * MB },
      { name: 'hierarchy.zip', url: 'https://download.geonames.org/export/dump/hierarchy.zip', maxBytes: 12 * MB },
    ], recheckDays: 7,
    gives: 'Every country, first- and second-level division and populated place over 500 people, with parent codes.' },
  { id: 'naturalearth-admin', title: 'Natural Earth countries, states and provinces (1:10m)', publisher: 'Natural Earth', publisherUrl: 'https://www.naturalearthdata.com/',
    licence: 'public-domain', licenceUrl: 'https://www.naturalearthdata.com/about/terms-of-use/', licenceSeen: { how: 'seen', on: '2026-11-26' },
    attribution: 'Made with Natural Earth', files: [
      { name: 'ne_10m_admin_0_countries.zip', url: 'https://naciscdn.org/naturalearth/10m/cultural/ne_10m_admin_0_countries.zip', maxBytes: 20 * MB },
      { name: 'ne_10m_admin_1_states_provinces.zip', url: 'https://naciscdn.org/naturalearth/10m/cultural/ne_10m_admin_1_states_provinces.zip', maxBytes: 40 * MB },
      { name: 'ne_10m_populated_places.zip', url: 'https://naciscdn.org/naturalearth/10m/cultural/ne_10m_populated_places.zip', maxBytes: 20 * MB },
    ], recheckDays: 30,
    gives: 'Country and state/province outlines, with ISO 3166-2, GeoNames and Wikidata codes that join them to places.' },
  { id: 'ourairports', title: 'OurAirports airports', publisher: 'OurAirports', publisherUrl: 'https://ourairports.com/data/',
    licence: 'public-domain', licenceUrl: 'https://ourairports.com/data/', licenceSeen: { how: 'check', on: '2026-11-27', note: 'The data page releases the files to the public domain; read word for word before export.' },
    attribution: 'OurAirports (ourairports.com)', files: [
      { name: 'airports.csv', url: 'https://davidmegginson.github.io/ourairports-data/airports.csv', maxBytes: 40 * MB },
    // Monthly, though the publisher updates daily: each kept revision adds about 3,300 per-place figure links.
    ], recheckDays: 30,
    gives: 'Airports, airfields, heliports and seaplane bases, with type, codes and position.' },
  { id: 'wri-power-plants', title: 'Global Power Plant Database v1.3.0', publisher: 'World Resources Institute', publisherUrl: 'https://datasets.wri.org/dataset/globalpowerplantdatabase',
    licence: 'CC-BY-4.0', licenceUrl: 'https://creativecommons.org/licenses/by/4.0/', licenceSeen: { how: 'seen', on: '2026-11-26', note: 'Frozen since June 2021: plants built or closed since then are missing.' },
    attribution: 'Global Energy Observatory, Google, KTH Royal Institute of Technology in Stockholm, Enipedia, World Resources Institute. 2021. Global Power Plant Database v1.3.0',
    files: [
      { name: 'global_power_plant_database_v_1_3.zip', url: 'https://wri-dataportal-prod.s3.amazonaws.com/manual/global_power_plant_database_v_1_3.zip', maxBytes: 20 * MB },
    ], recheckDays: 90,
    gives: 'About 35,000 power plants with fuel, capacity and commissioning year.' },
  { id: 'ucdp-ged', title: 'UCDP Georeferenced Event Dataset 26.1', publisher: 'Uppsala Conflict Data Program', publisherUrl: 'https://ucdp.uu.se/downloads/',
    licence: 'CC-BY-4.0', licenceUrl: 'https://creativecommons.org/licenses/by/4.0/', licenceSeen: { how: 'seen', on: '2026-11-26' },
    attribution: 'Uppsala Conflict Data Program (UCDP), Georeferenced Event Dataset (GED) Global version 26.1', files: [
      { name: 'ged261-csv.zip', url: 'https://ucdp.uu.se/downloads/ged/ged261-csv.zip', maxBytes: 80 * MB },
    ], recheckDays: 30,
    gives: 'Organised violence events 1989-2025 with date, place precision, sides and fatality estimates.' },
  { id: 'kontur-population', title: 'Kontur Population (H3 hexagons), 1 Nov 2023', publisher: 'Kontur', publisherUrl: 'https://data.humdata.org/dataset/kontur-population-dataset',
    licence: 'CC-BY-4.0', licenceUrl: 'https://creativecommons.org/licenses/by/4.0/', licenceSeen: { how: 'check', on: '2026-11-27', note: 'The publisher page says CC BY without a version; recorded as 4.0 pending a word-for-word check.' },
    attribution: 'Kontur Population dataset (kontur.io), CC BY', files: [
      { name: 'kontur_population_20231101_r4.gpkg.gz', url: 'https://geodata-eu-central-1-kontur-public.s3.eu-central-1.amazonaws.com/kontur_datasets/kontur_population_20231101_r4.gpkg.gz', maxBytes: 20 * MB },
      { name: 'kontur_population_20231101_r6.gpkg.gz', url: 'https://geodata-eu-central-1-kontur-public.s3.eu-central-1.amazonaws.com/kontur_datasets/kontur_population_20231101_r6.gpkg.gz', maxBytes: 260 * MB },
    ], recheckDays: 180,
    gives: 'Population per hexagon (about 1,770 km2 and 36 km2 cells), from global building and census data.' },
  // Owner, 28 Nov 2026: "build the gorgeous visuals for the cable flow and outage data ... tie it into the existing
  // infrastructure". Per-cable details (owners, length, ready-for-service year, landing list) are read one cable at a
  // time after these files, politely (cableDataset.ts), into the same revision folder.
  { id: 'submarine-cables', title: 'Submarine Cable Map (cables and landing stations)', publisher: 'TeleGeography', publisherUrl: 'https://www.submarinecablemap.com/',
    licence: 'telegeography-map-terms', licenceUrl: 'https://www.submarinecablemap.com/', licenceSeen: { how: 'seen', on: '2026-11-28',
      note: 'About page: references and captures under CC BY-SA 4.0; commercial use of the data needs the publisher\'s licence. Personal research use only.' },
    attribution: 'TeleGeography Submarine Cable Map (submarinecablemap.com)', files: [
      { name: 'cable-geo.json', url: 'https://www.submarinecablemap.com/api/v3/cable/cable-geo.json', maxBytes: 12 * MB },
      { name: 'landing-point-geo.json', url: 'https://www.submarinecablemap.com/api/v3/landing-point/landing-point-geo.json', maxBytes: 6 * MB },
      { name: 'all.json', url: 'https://www.submarinecablemap.com/api/v3/cable/all.json', maxBytes: 2 * MB },
    ], recheckDays: 14,
    gives: 'Every listed submarine cable with its route, owners, length and ready-for-service year, and its landing stations.' },
  { id: 'tectonic-plates', title: 'Tectonic plates and boundaries (PB2002)', publisher: 'Peter Bird (2003), via Hugo Ahlenius and Nordpil', publisherUrl: 'https://github.com/fraxen/tectonicplates',
    licence: 'ODC-By-1.0', licenceUrl: 'https://opendatacommons.org/licenses/by/1-0/', licenceSeen: { how: 'seen', on: '2026-11-28' },
    attribution: 'Bird, P. (2003) An updated digital model of plate boundaries; GIS conversion by Hugo Ahlenius, Nordpil. ODC-By 1.0', files: [
      { name: 'PB2002_boundaries.json', url: 'https://raw.githubusercontent.com/fraxen/tectonicplates/master/GeoJSON/PB2002_boundaries.json', maxBytes: 4 * MB },
      { name: 'PB2002_plates.json', url: 'https://raw.githubusercontent.com/fraxen/tectonicplates/master/GeoJSON/PB2002_plates.json', maxBytes: 4 * MB },
    ], recheckDays: 365,
    gives: '52 plates and 241 boundary segments between them, with subduction zones marked.' },
];

export function worldDataset(id: string) {
  return WORLD_DATASETS.find(entry => entry.id === id) || null;
}
