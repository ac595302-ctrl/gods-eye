import { z } from 'zod';
import { canonicalParentPinSchema } from './canonicalParentPins';
import { memoryMapLayerSchema } from './memoryMapLayer';

export const MAX_SAVED_PLACES = 200;
export const savedPlacePage = z.array(z.object({
  objectId: z.string().trim().min(1).max(180), expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
}).strict()).min(1).max(500).refine(items => new Set(items.map(item => item.objectId)).size === items.length);
export const savedPlaces = z.array(z.object({
  placement: memoryMapLayerSchema.shape.placements.element, pin: canonicalParentPinSchema,
}).strict()).max(MAX_SAVED_PLACES);
export type SavedPlace = z.infer<typeof savedPlaces>[number];
export type PlaceRequest = z.infer<typeof savedPlacePage>[number];

export function savedPlaceRequests(nodes: readonly { id: string; isDecorative?: boolean; entity?: { metadata?: Record<string, unknown> } }[]) {
  const rows: PlaceRequest[] = [], seen = new Set<string>();
  for (const node of nodes) {
    if (node.isDecorative) continue;
    const meta = node.entity?.metadata, objectId = meta?.worldMemoryNodeId, expectedRevision = meta?.graphRevision;
    if (typeof objectId !== 'string' || !objectId || objectId.trim() !== objectId || objectId.length > 180 ||
      node.id !== 'object:' + objectId || seen.has(objectId) ||
      typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
      throw Error('Refresh the map to check all record identities and versions.');
    seen.add(objectId);
    rows.push({ objectId, expectedRevision });
    if (rows.length > 5000) throw Error('A saved layer checks up to 5,000 records. Narrow the current view first.');
  }
  return rows;
}

export function checkedPlaces(request: PlaceRequest[], body: unknown) {
  const { checked, places } = z.object({ checked: z.number(), places: savedPlaces }).strict().parse(body);
  const wanted = new Map(request.map(r => [r.objectId, r.expectedRevision]));
  if (checked !== request.length || wanted.size !== checked || places.some(({ pin, placement }) =>
    pin.objectId !== placement.id || pin.revision !== wanted.get(placement.id) || !wanted.delete(placement.id)))
    throw Error('The locations no longer match this map. Refresh it and try again.');
  return places;
}
