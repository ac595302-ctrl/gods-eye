import { countryPlaceId, normalizePlaceName as normalize, type PlacePath, type PlaceStep } from '../../../../shared/placePath';
import countryNames from './gazetteer/countries.json' with { type:'json' };
import countryLabels from './gazetteer/countryLabels.json' with { type:'json' };
import type { City } from './cityResolver';

type Bounds = { west: number; east: number; north: number; south: number };
export type Division = { id: number; label: string; region?: Division; code: string; bounds?: Bounds };
export type ReportedArea = { names: string[]; lat: number; lng: number; placePath: PlacePath; basis: string };
const administrative = new Map<string, Division[]>();

export function countryPath(code: string): PlacePath | undefined {
  const id = countryPlaceId(code);
  const label = countryNames[code as keyof typeof countryNames]?.trim();
  return id && label ? [{ id, label, level: 'country', countryCode: code }] : undefined;
}

function step(id: number, label: string, level: PlaceStep['level'], countryCode: string): PlaceStep {
  return { id: 'registry:geonames:' + id, label, level, countryCode };
}

export function divisionPath(area: Division): PlacePath {
  const country = countryPath(area.code);
  if (!country) return [];
  if (area.region) return [step(area.id, area.label, 'district', area.code), ...divisionPath(area.region)];
  return [step(area.id, area.label, 'region', area.code), ...country];
}

export function cityPath(city: City): PlacePath | undefined {
  const parents = city.division ? divisionPath(city.division) : countryPath(city.country);
  if (!parents?.length) return;
  return [step(city.id, city.names[0], 'locality', city.country), ...parents];
}

/** Only public registry entries are indexed. Parent rows use the same ID joins as
 * the optional GeoNames import in Memory. Release with the shared city index. */
export function readCityParents(data: {areas:string; parents:string; aliases: Record<string,string[]>}) {
  const areas: Division[] = [];
  for (const [id, label, parent] of JSON.parse(data.areas) as Array<[number, string, number | string]>) {
    const region = typeof parent === 'number' ? areas[parent - 1] : undefined;
    const area: Division = { id, label, region, code: typeof parent === 'string' ? parent : region!.code };
    areas.push(area);
    const name = normalize(label);
    const group = administrative.get(name) || [];
    group.push(area);
    administrative.set(name, group);
  }
  const references = JSON.parse(data.parents) as Record<number, number>;
  return (city: City) => {
    const area = areas[references[city.id] - 1];
    if (area?.code === city.country) {
      city.division = area;
      for (let parent: Division | undefined = area; parent; parent = parent.region) {
        const b = parent.bounds ??= { west: city.lng, east: city.lng, south: city.lat, north: city.lat };
        b.west = Math.min(b.west, city.lng);
        b.east = Math.max(b.east, city.lng);
        b.north = Math.max(b.north, city.lat);
        b.south = Math.min(b.south, city.lat);
      }
    }
    if (data.aliases[city.id]) city.names.push(...data.aliases[city.id]);
  };
}

export const releaseCityParents = () => administrative.clear();

export function findDivision(name: string, code?: string, level?: 'district' | 'region') {
  const matches = (administrative.get(normalize(name)) || []).filter(item =>
    (!code || item.code === code) && (!level || (level === 'district') === Boolean(item.region)));
  return matches.length === 1 ? matches[0] : undefined;
}

/** A bounded search of administrative names. Used for selection, never inference. */
export function divisionChoices(term: string) {
  const choices: Division[] = [];
  for (const [name, areas] of administrative) {
    if (name !== term && !term.startsWith(name + ' ')) continue;
    for (const area of areas) {
      const qualifier = term.slice(name.length + 1);
      const path = divisionPath(area);
      if (!path.length || (qualifier && ![area.code, ...path.slice(1).map(item => item.label)].some(label => normalize(label) === qualifier))) continue;
      if (area.bounds && area.bounds.east - area.bounds.west < 180) choices.push(area);
      if (choices.length >= 16) return choices;
    }
  }
  return choices;
}

// GeoNames hydrographic features. Match a complete name before checking for a
// city embedded in it. A bay reference is not a prison or base coordinate.
export const namedFeatures: ReportedArea[] = [{
  names: ['Guantánamo Bay', 'Guantanamo Bay', 'Bahía de Guantánamo', 'Bahia de Guantanamo'],
  lat: 20.007712, lng: -75.122779,
  placePath: [step(3557688, 'Guantánamo Bay', 'feature', 'CU'), step(3557685, 'Guantánamo Province', 'region', 'CU'), ...countryPath('CU')!],
  basis: 'GeoNames 3557688 · representative bay point',
}];

export function countryReference(code: string, names: string[]): ReportedArea | undefined {
  const placePath = countryPath(code);
  const point = countryLabels[code as keyof typeof countryLabels];
  if (point && placePath) return { names: [...new Set([placePath[0].label, ...names])], placePath, lat:point[0], lng:point[1], basis:'Natural Earth country label · country only' };
}

export function divisionReference(area: Division): ReportedArea | undefined {
  const b = area.bounds, placePath = divisionPath(area);
  if (!b || b.east - b.west >= 180 || !placePath.length) return;
  return { names:[area.label], placePath, lat:(b.south + b.north) / 2, lng:(b.west + b.east) / 2,
    basis:'GeoNames ' + area.id + ' · approximate frame of listed towns' };
}
