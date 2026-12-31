import type { WorldMemoryObject, WorldMemoryRelation } from '../../../types/worldMemory';
import type { SourceAnchor } from '../../../shared/worldMetadataAnchor';

export type WorldMemoryPlacementBasis =
  | 'object-metadata'
  | 'related-location'
  | 'gazetteer'
  /** An object not typed as a place whose whole label is exactly a known place. */
  | 'gazetteer-exact';

export type WorldMemoryPlacement = {
  lat: number;
  lng: number;
  /** How the coordinate was obtained, so the operator can judge its strength. */
  basis: WorldMemoryPlacementBasis;
  /** Populated when the coordinate came from a different object than the match. */
  viaObjectId?: string;
  viaLabel?: string;
};

export type WorldMemoryPlacementContext = {
  /** Relations touching the matched object, from the catalog page. */
  relations: readonly WorldMemoryRelation[];
  /** Incomplete neighborhoods cannot establish a unique related location. */
  relationsComplete?: boolean;
  /** Objects reachable through those relations, indexed by id. */
  relatedObjects: ReadonlyMap<string, WorldMemoryObject>;
  /** Coordinate reader shared with the rest of the map. */
  readCoordinates: (value: unknown) => { lat: number; lng: number } | null;
  readAnchor?: (value: unknown) => SourceAnchor;
  /** Gazetteer lookup used only when the graph cannot answer. */
  resolvePlaceName: (label: string) => { lat: number; lng: number; label: string } | null;
};

/** Subtypes the catalog uses to mark an object as a place. */
const PLACE_SUBTYPES = new Set(['location', 'place', 'city', 'country', 'region']);

function isTypedPlace(object: WorldMemoryObject) {
  return object.kind === 'location' || PLACE_SUBTYPES.has(String(object.subtype || '').toLowerCase());
}

function normalizeLabel(value: string) {
  return String(value || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** Relation types that place an object at a location rather than merely mentioning one. */
const LOCATING_RELATION_TYPES = new Set([
  'located_in',
  'located_at',
  'headquartered_in',
  'based_in',
  'occurred_in',
  'occurred_at',
  'takes_place_in',
  'operates_in',
  'born_in',
  'died_in',
]);

export function isLocatingRelation(relation: WorldMemoryRelation) {
  return LOCATING_RELATION_TYPES.has(String(relation.relationType || '').toLowerCase());
}

/**
 * Resolves where a canonical Unified Memory object belongs on the map.
 *
 * The graph is consulted before the gazetteer so an object that is related to a
 * known location is placed by its recorded relation rather than by a name that
 * merely looks like a place.
 */
export function resolveWorldMemoryObjectPlacement(
  object: WorldMemoryObject,
  context: WorldMemoryPlacementContext,
): WorldMemoryPlacement | null {
  const anchor = context.readAnchor?.(object.metadata);
  if (anchor && (anchor.state === 'invalid' || anchor.state === 'ambiguous')) return null;
  const direct = context.readCoordinates(object.metadata);
  if (direct) return { ...direct, basis: 'object-metadata' };

  // Mention/co-occurrence/topic links do not locate an object. A directed
  // locating edge must point FROM the match TO a place; reversing it would
  // place a city at an entity that happens to be headquartered there.
  const locating = context.relationsComplete === false ? [] : context.relations.filter(relation => relation.sourceObjectId === object.id && relation.status==='verified' && isLocatingRelation(relation));
  const placements: WorldMemoryPlacement[] = [];
  for (const relation of locating) {
    const entry = { id: relation.targetObjectId };
    const related = context.relatedObjects.get(entry.id);
    if (!related || related.kind !== 'location') return null;
    const relatedAnchor = context.readAnchor?.(related.metadata);
    if (relatedAnchor && (relatedAnchor.state === 'invalid' || relatedAnchor.state === 'ambiguous')) return null;
    const coordinates = context.readCoordinates(related.metadata)
      || context.resolvePlaceName(related.displayLabel);
    if (!coordinates) return null;
    placements.push({
      ...coordinates,
      basis: 'related-location',
      viaObjectId: related.id,
      viaLabel: related.displayLabel,
    });
  }
  const uniquePlaces = new Map(placements.map(placement => [`${placement.lat.toFixed(5)}|${placement.lng.toFixed(5)}`, placement]));
  if (uniquePlaces.size === 1) return uniquePlaces.values().next().value!;
  // Retain the catalog result, but do not choose an arbitrary pin when the
  // recorded relations provide several possible locations.
  if (uniquePlaces.size > 1) return null;

  // Last resort: the object may itself name a place.
  const named = context.resolvePlaceName(object.displayLabel);
  if (!named) return null;
  if (isTypedPlace(object)) return { lat: named.lat, lng: named.lng, basis: 'gazetteer' };

  // An object that is not typed as a place is only placed when its whole label
  // is exactly a known place. This admits records the ingest classified as
  // "other" (countries and cities routinely are) without letting a partial name
  // match drag an organization or a headline onto the map.
  if (object.kind === 'entity' && String(object.subtype || 'other').toLowerCase() === 'other' &&
      normalizeLabel(named.label) === normalizeLabel(object.displayLabel)) {
    return { lat: named.lat, lng: named.lng, basis: 'gazetteer-exact' };
  }
  return null;
}

/** Ids on the far side of a relation set, bounded for a single by-ids read. */
export function placementObjectIndex(objects: readonly WorldMemoryObject[], neighbors: readonly WorldMemoryObject[] = []) {
  return new Map([...objects, ...neighbors].map(object => [object.id, object]));
}

/** Ids on the far side of a relation set, bounded for a single by-ids read. */
export function relatedObjectIds(
  objects: readonly WorldMemoryObject[],
  relations: readonly WorldMemoryRelation[],
  limit = 120,
): string[] {
  const own = new Set(objects.map((object) => object.id));
  const ids = new Set<string>();
  for (const relation of relations) {
    if (own.has(relation.sourceObjectId) && !own.has(relation.targetObjectId)) ids.add(relation.targetObjectId);
    if (own.has(relation.targetObjectId) && !own.has(relation.sourceObjectId)) ids.add(relation.sourceObjectId);
    if (ids.size >= limit) break;
  }
  return [...ids].slice(0, limit);
}

/** The first retrievable source URL recorded on an object, if any. */
export function worldMemorySourceUrl(object: WorldMemoryObject): string | null {
  const metadata = object.metadata || {};
  const candidates = [
    metadata.url,
    metadata.link,
    metadata.sourceUrl,
    metadata.canonicalUrl,
    (metadata.source as Record<string, unknown> | undefined)?.url,
  ];
  for (const candidate of candidates) {
    const value = String(candidate || '').trim();
    if (/^https?:\/\//i.test(value)) return value;
  }
  return null;
}
