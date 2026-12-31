import type { NewsRegion } from '../runtime/geographic-data/newsGeoExtraction';

export const WORLD_MAP_REGIONAL_SWEEPS: {
  key: string;
  label: string;
  region: Exclude<NewsRegion, 'global'>;
  feedRegion: string;
  query: string;
}[] = [
  {
    key: 'REGION_AFRICA',
    label: 'Africa',
    region: 'africa',
    feedRegion: 'africa',
    query: 'Africa Nigeria Kenya Ethiopia South Africa Sudan Congo Sahel Horn of Africa election security conflict economy climate',
  },
  {
    key: 'REGION_MIDDLE_EAST',
    label: 'Middle East',
    region: 'middle-east',
    feedRegion: 'middleEast',
    query: 'Middle East Gaza Israel Iran Saudi Arabia Yemen Lebanon Syria Iraq Red Sea diplomacy security energy',
  },
  {
    key: 'REGION_LATIN_AMERICA',
    label: 'Latin America',
    region: 'latin-america',
    feedRegion: 'latinAmerica',
    query: 'Latin America Mexico Brazil Argentina Colombia Chile Venezuela Haiti Ecuador election security economy migration climate',
  },
  {
    key: 'REGION_ASIA_PACIFIC',
    label: 'Asia-Pacific',
    region: 'asia-pacific',
    feedRegion: 'asia',
    query: 'Asia Pacific China Japan India Indonesia Philippines Australia Taiwan South China Sea Myanmar Korea security economy climate',
  },
  {
    key: 'REGION_EUROPE',
    label: 'Europe',
    region: 'europe',
    feedRegion: 'europe',
    query: 'Europe Ukraine Russia Germany France Italy Poland United Kingdom NATO European Union election defense economy energy',
  },
  {
    key: 'REGION_NORTH_AMERICA',
    label: 'North America',
    region: 'north-america',
    feedRegion: 'us',
    query: '"United States" Canada Mexico election economy markets weather security infrastructure sports',
  },
  {
    key: 'REGION_CARIBBEAN',
    label: 'Caribbean',
    region: 'latin-america',
    feedRegion: 'latinAmerica',
    query: 'Caribbean Haiti Jamaica Dominican Republic Puerto Rico Cuba Bahamas migration security weather economy',
  },
  {
    key: 'REGION_OCEANIA',
    label: 'Oceania',
    region: 'asia-pacific',
    feedRegion: 'asia',
    query: 'Oceania Australia New Zealand Papua New Guinea Pacific Islands politics climate security economy',
  },
];

// These IDs belong to session receipts. The articles referenced by each
// receipt have separate identities, revisions and access controls.
export const regionalSweepReceiptId = (key: string) => 'wm_regional_news_' + key.toLowerCase();
const receiptIds = new Set(WORLD_MAP_REGIONAL_SWEEPS.map(sweep => regionalSweepReceiptId(sweep.key)));
export const isRegionalSweepReceipt = (id: string) => receiptIds.has(id);
