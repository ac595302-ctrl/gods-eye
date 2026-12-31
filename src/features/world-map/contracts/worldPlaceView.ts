/** One place's Unified Memory view for the World Map inspector (server `worldPlaceRoutes.ts`, UI `WorldPlaceMemory.tsx`). */
export interface WorldPlaceFigure { datasetObjectId: string; datasetLabel: string; measure: string; label: string; value: number; unit: string; period: string | null;
  revision: string; aggregation: string; relationId: string;
  /** `publisher_value` (the publisher's own figure) or `calculation` (counted or summed from the publisher's rows). */
  basis?: string; approximate?: boolean; note?: string }
export interface WorldPlaceView {
  objectId: string; label: string; subtype: string; level: string | null; identifiers: Record<string, string>;
  parents: Array<{ relationId: string; objectId: string; label: string; scheme: string; level: string | null; validFrom: string | null; validTo: string | null; disputed: boolean; status: string }>;
  children: { items: Array<{ relationId: string; objectId: string; label: string; scheme: string; level: string | null }>; more: boolean };
  /** Sourced lateral border relations, kept distinct from the containment and grouping links above. */
  neighboringPlaces?: Array<{ relationId: string; objectId: string; label: string; status: string; revision?: string; listedAt?: string }>;
  figures: WorldPlaceFigure[];
  /** Dataset records that describe this place or anything under it (sub-regions, cities): counted, never summed. */
  withDescendants: { records: number; places: number; truncated: boolean };
  /** The record's own description and registry facts (GeoNames, Natural Earth), each with its source. */
  description?: string;
  facts?: Array<{ key: string; label: string; value: string; source: string }>;
  /** Where the map places it: the registry's point, else the Wikidata item's coordinate, else Natural Earth's label point. */
  point?: { lat: number; lng: number; source: string } | null;
  /** No position of its own (a county from the registry codes): the middle of the listed places under it with one, how
   * far they spread and how many there are. For the card's relief picture only; never placed on the map as this place. */
  groundCentre?: { lat: number; lng: number; spreadKm: number; places: number } | null;
  /** The picture named on the record by the Wikidata pass; the photo itself comes from `/api/world-map/places/picture/:objectId`. */
  picture?: { property: string; file: string; collage?: boolean } | null;
  /** The containment chain from the country down to the nearest parent (registry admin links; a town's county last). */
  ancestors?: Array<{ objectId: string; label: string; level: string | null }>;
  /** Whether the Wikidata pass has looked at this place yet (`null`: not yet). */
  pictureCheckedAt?: string | null;
  /** Retained articles about this place or a place under it, newest first (owner, 28 Nov 2026: sub-entities form their
   * own connections). `via`: the place under this one the article is about (absent when it is about this place);
   * `topic`: the news place topic it was tagged with, which names that place (a reviewed `refers_to` link). */
  news?: { items: Array<{ objectId: string; label: string; updatedAt: string; via: { objectId: string; label: string } | null; topic: string | null }>; total: number };
}
/** The photo for a place card, with the licence and author Wikimedia Commons states for the file. */
export type WorldPlacePicture = { state: 'ready'; src: string; width: number; height: number; property: string; collage: boolean; file: string;
  credit: { artist: string | null; licence: string | null; licenceUrl: string | null; pageUrl: string | null; attributionRequired: boolean } }
  | { state: 'none' | 'not_checked' | 'failed'; reason: string };
