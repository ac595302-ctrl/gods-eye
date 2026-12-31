import { cityPath, countryPath, divisionChoices, divisionPath, findDivision, namedFeatures } from '../runtime/geographic-data/registryPaths';
import { normalizePlaceName as normalize } from '../../../shared/placePath';
import countries from '../runtime/geographic-data/gazetteer/countries.json' with { type: 'json' };
import extents from '../runtime/geographic-data/gazetteer/situationPlaceExtents.json' with { type: 'json' };
import majorCities from '../runtime/geographic-data/gazetteer/situationCountryCities.json' with { type: 'json' };
import { situationPlaceSchema, type SituationPlace } from '../contracts/situationPlace';
import type { SituationArea } from '../contracts/situationFilter';

// Server only: compact, offline framing derived from Natural Earth and the
// existing GeoNames city index. Sources and limitations are in situationPlaceExtents.md.
const countryNames = countries as Record<string, string>;
const countryExtents = extents.countries as Record<string, number[]>;
const regionExtents = extents.regions as Array<[string, string, number[]]>;
const countryAliases: Record<string, string[]> = {
  US: ['USA', 'United States of America'], GB: ['UK', 'Great Britain', 'Britain'],
  AE: ['UAE'], TR: ['Türkiye', 'Turkey'], CD: ['DR Congo', 'DRC'],
  PS: ['Palestine'], CZ: ['Czech Republic'], CI: ['Côte d’Ivoire'],
};
// A small reviewed subset of FCDO citizen names, documented beside the data.
const citizenTerms: Record<string, string> = {
  AU: 'Australian', BR: 'Brazilian', CA: 'Canadian', CN: 'Chinese', CU: 'Cuban',
  DE: 'German', ES: 'Spanish', FR: 'French', GB: 'British', IL: 'Israeli',
  IN: 'Indian', IR: 'Iranian', IT: 'Italian', JP: 'Japanese', MX: 'Mexican',
  PS: 'Palestinian', RU: 'Russian', UA: 'Ukrainian', US: 'American',
};
const round = (value: number) => Math.round(value * 10_000) / 10_000;
const wrap = (lng: number) => ((lng + 540) % 360) - 180;
const cleanAliases = (names: string[]) => [...new Set(names.map(name => name.trim()).filter(name => name && name.length <= 120))].slice(0, 12);

function box(values: number[]): SituationArea {
  const [west, south, east, north] = values;
  return { west, south, east, north };
}

function focus(area: SituationArea): Pick<SituationPlace, 'lat' | 'lng' | 'range'> {
  const lat = round((area.south + area.north) / 2);
  const width = area.west === -180 && area.east === 180 ? 360 : (area.east - area.west + 360) % 360;
  const lng = round(wrap(area.west + width / 2));
  const heightKm = (area.north - area.south) * 111.2;
  const widthKm = width * 111.2 * Math.max(0.1, Math.cos(lat * Math.PI / 180));
  return { lat, lng, range: Math.max(80_000, Math.min(10_000_000, Math.ceil(Math.max(heightKm, widthKm) * 1_400))) };
}

/** GeoNames supplies a point, not a city boundary. This is a 25 km focus on
 * each side of that point; a high-latitude focus can cover all longitudes. */
function cityArea(lat: number, lng: number): SituationArea {
  const dLat = 25 / 111.2;
  const south = Math.max(-90, lat - dLat), north = Math.min(90, lat + dLat);
  const dLng = dLat / Math.max(0.000001, Math.cos(lat * Math.PI / 180));
  if (south <= -90 || north >= 90 || dLng >= 180) return { south: round(south), north: round(north), west: -180, east: 180 };
  return { south: round(south), north: round(north), west: round(wrap(lng - dLng)), east: round(wrap(lng + dLng)) };
}

function match(name: string, aliases: string[], query: string, qualifiers: string[] = []): number | undefined {
  for (const candidate of [name, ...aliases]) {
    const normalized = normalize(candidate);
    if (normalized === query) return 0;
  }
  for (const candidate of [name, ...aliases]) {
    const normalized = normalize(candidate);
    if (normalized.startsWith(query)) return 1;
    if (query.startsWith(normalized + ' ')) {
      const qualifier = query.slice(normalized.length + 1);
      if (qualifiers.some(value => { const key = normalize(value); return key === qualifier || key.startsWith(qualifier); })) return 0;
    }
  }
}

type Candidate = { place: SituationPlace; score: number; order: number };
const MAX_PLACES = 8;
const CITY_IDLE_MS = 3 * 60_000;
let releaseTimer: ReturnType<typeof setTimeout> | undefined;

/** Suggested whole-word reporting terms, not evidence of a place. Countries
 * get at most one sourced citizen term and one city from the local catalogue;
 * city and region selections never inherit their country's terms. */
export function situationPlaceTerms(place: SituationPlace): string[] {
  const terms: string[] = [], seen = new Set<string>();
  const add = (value: string | undefined, allowShort = false) => {
    if (!value) return;
    const term = value.trim(), key = normalize(term);
    if (!key || !allowShort && key.replace(/\s/g, '').length < 4 || seen.has(key) || terms.length === 4) return;
    seen.add(key);
    terms.push(term);
  };
  add(place.label, place.kind !== 'country');
  if (place.kind === 'country') {
    add(citizenTerms[place.countryCode]);
    add((majorCities as Record<string, string>)[place.countryCode]);
  } else if (place.kind === 'city') {
    // The display label can include an administrative qualifier; the city name
    // alone is also how it occurs in reporting.
    add(place.label.split(',')[0], true);
  }
  for (const alias of place.aliases) add(alias);
  return terms;
}

/** The news resolver and this lookup share one index. Release only after all
 * city-index users have been quiet, never during an active batch of articles. */
function releaseWhenIdle(city: typeof import('../runtime/geographic-data/cityResolver'), news: typeof import('../runtime/geographic-data/newsGeoExtraction')) {
  if (releaseTimer) clearTimeout(releaseTimer);
  const release = () => {
    const wait = CITY_IDLE_MS - (Date.now() - city.specificCityIndexLastUse());
    if (wait > 0) { releaseTimer = setTimeout(release, wait); releaseTimer.unref?.(); return; }
    releaseTimer = undefined;
    news.releaseNewsCityGazetteer();
  };
  releaseTimer = setTimeout(release, CITY_IDLE_MS);
  releaseTimer.unref?.();
}

/** Look up an explicitly named focus; no network, model, publisher or IP inference. */
export async function searchSituationPlaces(query: string): Promise<SituationPlace[]> {
  if (typeof query !== 'string' || query.length > 120) return [];
  const term = normalize(query);
  if (term.length < 2) return [];
  const candidates: Candidate[] = [];
  for (const [code, values] of Object.entries(countryExtents)) {
    const country = countryNames[code]?.trim();
    if (!country) continue;
    const aliases = cleanAliases(countryAliases[code] || []);
    const score = match(country, [...aliases, code], term);
    if (score === undefined) continue;
    const area = box(values);
    candidates.push({ place: { label: country, country, countryCode: code, kind: 'country', placePath: countryPath(code), area, ...focus(area), aliases }, score, order: 0 });
  }
  for (const [label, code, values] of regionExtents) {
    const country = countryNames[code]?.trim();
    if (!country) continue;
    const score = match(label, [], term, [country, code, ...(countryAliases[code] || [])]);
    if (score === undefined) continue;
    const area = box(values);
    candidates.push({ place: { label, country, countryCode: code, kind: 'region', area, ...focus(area), aliases: [] }, score, order: 1 });
  }
  const [city, news] = await Promise.all([
    import('../runtime/geographic-data/cityResolver'),
    import('../runtime/geographic-data/newsGeoExtraction'),
  ]);
  for (let attempt = 0; attempt < 2 && !news.newsCityGazetteerReady(); attempt++) await news.warmNewsCityGazetteer();
  if (!news.newsCityGazetteerReady()) throw Error('The city catalogue did not load.');
  for (const {place} of candidates) {
    if (place.kind !== 'region') continue;
    const region = findDivision(place.label, place.countryCode, 'region');
    if (region) place.placePath = divisionPath(region);
  }
  for (const feature of namedFeatures) {
    const { placePath, lat, lng, names } = feature;
    const { countryCode, label } = placePath[0];
    const country = countryNames[countryCode];
    const score = match(label, names, term, [country, countryCode]);
    if (score === undefined) continue;
    candidates.push({ place: { label, country, countryCode, kind:'feature', lat, lng, area:cityArea(lat,lng),
      range:100_000, aliases:cleanAliases(names.slice(1)), placePath }, score, order:1 });
  }
  for (const division of divisionChoices(term)) {
    const placePath = divisionPath(division);
    const { countryCode, label } = placePath[0];
    if (!Object.hasOwn(countryExtents,countryCode) || candidates.some(({place})=>place.placePath?.[0]?.id===placePath[0].id)) continue;
    const country = countryNames[countryCode];
    // No polygon for this area. Frame the listed city points only, with
    // padding for a small district or one represented by just one city.
    const b = division.bounds!;
    const sw = cityArea(b.south,b.west), ne = cityArea(b.north,b.east);
    const area = {south:sw.south, west:sw.west, north:ne.north, east:ne.east};
    candidates.push({ place: { label, country, countryCode, kind:division.region?'district':'region',
      area, ...focus(area), aliases:[], placePath }, score:0, order:3 });
  }
  for (const { city: found, score } of city.searchSpecificCities(term, 16)) {
    const country = countryNames[found.country]?.trim();
    const name = found.names[0]?.trim();
    // The GeoNames table also has historical and user-assigned codes. A result
    // must use a current ISO country code supported by the country catalogue.
    if (!country || !name || !Object.hasOwn(countryExtents, found.country)) continue;
    const label = found.admin && normalize(found.admin) !== normalize(name) ? `${name}, ${found.admin}` : name;
    const area = cityArea(found.lat, found.lng);
    candidates.push({ place: { label, country, countryCode: found.country, kind: 'city', placePath: cityPath(found), lat: found.lat, lng: found.lng,
      area, range: 100_000, aliases: cleanAliases(found.names.slice(1)) }, score, order: 2 });
  }
  releaseWhenIdle(city, news);
  return candidates.sort((a, b) => a.score - b.score || a.order - b.order)
    .map(candidate => situationPlaceSchema.safeParse(candidate.place))
    .filter((result): result is { success: true; data: SituationPlace } => result.success)
    .slice(0, MAX_PLACES).map(result => result.data);
}
