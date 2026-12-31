import { countryCanonicalKey, countryCode } from './countryIdentity';
import alpha3 from '../features/world-map/runtime/geographic-data/gazetteer/countryCodes.json' with {type:'json'};

/** The primary place mentioned by one revision, most specific first. IDs are
 * Unified Memory registry keys, even before an optional bulk registry admission.
 * District is the placement of a representative point. The path never asserts
 * that the city, event, person or publisher is contained by a legal boundary. */
export type PlaceLevel = 'locality' | 'feature' | 'district' | 'region' | 'country';
export interface PlaceStep { id: string; label: string; level: PlaceLevel; countryCode: string }
export type PlacePath = PlaceStep[];
export const normalizePlaceName = (text:string) => text.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu,' ').trim();

export function countryPlaceId(code: string): string | undefined {
  if (!Object.hasOwn(alpha3, code)) return;
  return countryCanonicalKey(countryCode({ alpha3: alpha3[code as keyof typeof alpha3], registry: 'geonames', code }));
}

const levels = new Map<PlaceLevel, number>([['feature', 0], ['locality', 0], ['district', 1], ['region', 2], ['country', 3]]);
export function isPlacePath(value: unknown): value is PlacePath {
  if (!Array.isArray(value) || !value.length || value.length > 4) return false;
  const code = value[0]?.countryCode;
  const countryId = typeof code === 'string' && countryPlaceId(code);
  if (!countryId || value.at(-1)?.level !== 'country') return false;
  const ids = new Set<string>();
  let order = -1;
  for (const step of value) {
    const rank = levels.get(step?.level);
    if (rank === undefined || rank <= order || step.countryCode !== code || ids.has(step.id)
      || typeof step.label !== 'string' || !step.label.trim() || step.label.length > 160
      || typeof step.id !== 'string' || (step.level === 'country' ? step.id !== countryId : !/^registry:geonames:[1-9]\d{0,11}$/.test(step.id))) return false;
    order = rank;
    ids.add(step.id);
  }
  return true;
}

export function matchesPlacePath(path: PlacePath | undefined, id: string, includeDescendants = false): boolean {
  return isPlacePath(path) && (includeDescendants ? path.some(step => step.id === id) : path[0].id === id);
}

/** A literal text query remains separate from an explicit geographic scope. */
export function isPlaceQuery(query: unknown): query is `place:${string}` | `place-exact:${string}` {
  return typeof query === 'string' && /^(?:place|place-exact):/.test(query);
}
