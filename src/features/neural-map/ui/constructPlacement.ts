import { noJson } from '../../../shared/noJson';
import { MEMORY_MAP_LAYER_SCHEMA, memoryMapLayerSchema, type MemoryMapLayer } from '../../../shared/memoryMapLayer';
import { layerColorFor, readRecordPlaces, retainMapLayer } from './sendMapLayer';

/** Constructs on World Map (owner, 20 Nov 2026). A construct is placed only where a source supports it
 * (a referenced record's recorded place) or where the operator chooses a geocoded place; never at an
 * invented coordinate. The placement is a retained World Map layer keyed to the construct's canonical
 * record, so placing it again revises the same layer instead of adding a copy. */

export interface ConstructPlace {
  label: string;
  lat: number;
  lng: number;
  /** Why this point: a source record's recorded place, or the operator's geocoded choice. */
  basis: 'source-record' | 'operator-geocoded';
  detail: string;
  approximate?: boolean;
  needsReview?: boolean;
  sourceRecordId?: string;
}

export const constructLayerId = (recordId: string) => ('layer-construct-' + recordId.replace(/[^A-Za-z0-9._:-]/g, '-')).slice(0, 120);

/** Recorded places of the records a construct is built from (bounded; no geocoding, no model call). */
export async function constructSourcePlaces(recordIds: readonly string[], signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<ConstructPlace[]> {
  const ids = [...new Set(recordIds.filter(Boolean))].slice(0, 200);
  if (!ids.length) return [];
  const places = await readRecordPlaces(ids, signal, fetcher);
  return [...places.entries()].map(([id, place]) => ({
    label: place.label, lat: place.lat, lng: place.lng, basis: 'source-record' as const, sourceRecordId: id,
    detail: place.precision === 'region' ? 'Recorded place of a source record (region level)' : 'Recorded place of a source record',
    ...(place.precision === 'region' ? { approximate: true } : {}), ...(place.needsReview ? { needsReview: true } : {}),
  }));
}

/** Geocoded places for an operator-chosen name, through World Map's existing geocoder route. */
export async function geocodeConstructPlace(query: string, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<ConstructPlace[]> {
  const clean = query.trim().slice(0, 160);
  if (clean.length < 2) return [];
  const response = await fetcher(`/api/geo/search?q=${encodeURIComponent(clean)}&limit=5`, { cache: 'no-store', signal });
  if (!response.ok) throw Error('The place search is unavailable. Try again in a moment.');
  const payload = await response.json().catch(noJson);
  return (Array.isArray(payload?.results) ? payload.results : []).flatMap((row: Record<string, unknown>) => {
    const lat = Number(row?.lat), lng = Number(row?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return [];
    const label = String(row.label || row.name || row.display_name || clean).split(',').slice(0, 2).join(',').trim();
    return [{ label, lat, lng, basis: 'operator-geocoded' as const, detail: String(row.display_name || row.name || `${lat.toFixed(3)}, ${lng.toFixed(3)}`).slice(0, 200) }];
  });
}

/** The single-placement layer for a construct. The basis says exactly why the point is there. */
export function constructPlacementLayer(input: { recordId: string; title: string; place: ConstructPlace; now?: Date }): MemoryMapLayer {
  const id = constructLayerId(input.recordId);
  const basis = input.place.basis === 'source-record'
    ? `Placed at a source record's recorded place: ${input.place.label}${input.place.approximate ? ' (region level)' : ''}`
    : `Placed by the operator at a geocoded place: ${input.place.label}`;
  return memoryMapLayerSchema.parse({
    schema: MEMORY_MAP_LAYER_SCHEMA, id, name: `Construct: ${input.title}`.slice(0, 160), createdAt: (input.now || new Date()).toISOString(),
    from: { feature: 'neural-map', scope: `construct:${input.recordId}`.slice(0, 400) }, color: layerColorFor(id),
    placements: [{
      id: input.recordId.slice(0, 256), label: input.title.slice(0, 400), type: 'construct', lat: input.place.lat, lng: input.place.lng, basis: basis.slice(0, 200),
      ...(input.place.approximate ? { approximate: true } : {}), ...(input.place.needsReview ? { needsReview: true } : {}),
      ...(input.place.basis === 'source-record' && input.place.sourceRecordId ? { sourceRecordId: input.place.sourceRecordId.slice(0, 256) } : {}),
    }],
    relations: [], records: 1, unplaced: 0,
  });
}

/** Retain the placement layer in Unified Memory and return it for World Map to show. */
export async function placeConstruct(input: { recordId: string; title: string; place: ConstructPlace }) {
  const layer = constructPlacementLayer(input);
  await retainMapLayer(layer);
  return layer;
}
