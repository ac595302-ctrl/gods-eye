import { isPlacePath, matchesPlacePath, type PlacePath } from '../../../shared/placePath';
import { z } from 'zod';
import { inSituationArea, situationAreaLabel, situationAreaSchema, type SituationArea } from './situationFilter';

/** An operator-selected focus. Area is a map framing box, not a legal border
 * or evidence that an event occurred there. Longitude may cross the date line. */
export const situationPlaceSchema = z.object({
  label: z.string().trim().min(1).max(120),
  country: z.string().trim().min(1).max(120),
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  kind: z.enum(['country', 'city', 'region', 'district', 'feature']),
  placePath: z.custom<PlacePath>(isPlacePath).optional(),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  area: situationAreaSchema,
  range: z.number().finite().min(1_000).max(10_000_000),
  aliases: z.array(z.string().trim().min(1).max(120)).max(12),
}).strict().refine(value => !value.placePath || isPlacePath(value.placePath)
  && value.placePath[0].countryCode === value.countryCode
  && value.placePath[0].level === (value.kind === 'city' ? 'locality' : value.kind), 'The place and its registry path must agree.')
  .refine(value => inSituationArea(value, value.area), 'The focus must be inside its area.');

export type SituationPlace = z.infer<typeof situationPlaceSchema>;

/** A v1 watch keeps its first box. Up to three more registered places make a union of
 * independent areas, never a rectangle containing all the territory in between. */
export type WatchGeography = { area: SituationArea; place?: SituationPlace; additionalPlaces?: SituationPlace[] };
export const watchPlaceFields = {
  place: situationPlaceSchema.optional(),
  additionalPlaces: situationPlaceSchema.array().min(1).max(3).optional(),
};
export const placeKey = (place: SituationPlace) => place.placePath?.[0].id ??
  [place.countryCode, place.kind, place.lat, place.lng].join(':');
export const watchPlaces = (watch: Pick<WatchGeography, 'place' | 'additionalPlaces'>): SituationPlace[] =>
  watch.place ? [watch.place, ...watch.additionalPlaces || []] : [];

export function validWatchPlaces(watch: WatchGeography) {
  if (!watch.place) return !watch.additionalPlaces;
  const places = watchPlaces(watch);
  return (['south', 'west', 'north', 'east'] as const).every(edge => watch.area[edge] === watch.place!.area[edge])
    && new Set(places.map(placeKey)).size === places.length;
}

export function watchAreaDescription(watch: WatchGeography) {
  if (!watch.place) return situationAreaLabel(watch.area);
  return watchPlaces(watch).map(place => place.label).join(' · ');
}

type Located = { lat: number; lng: number; placePath?: PlacePath; precision?: string; geoPrecision?: string };
function inSelectedPlace(point: Located, place: SituationPlace) {
  const step = place.placePath?.[0];
  // A named country or regional centre is not a report from its capital. Exact
  // parentage also beats the overlap of two neighbouring countries' frames.
  if (step && point.placePath) return matchesPlacePath(point.placePath, step.id, true);
  const level = point.placePath?.[0].level ?? point.geoPrecision ?? point.precision;
  if (point.placePath && point.placePath[0]?.countryCode !== place.countryCode) return false;
  if (level === 'country' && place.kind !== 'country') return false;
  if (level === 'region' && !['region','country'].includes(place.kind)) return false;
  return inSituationArea(point, place.area);
}

export function inWatchArea(point: Located, watch: WatchGeography): boolean {
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng) || Math.abs(point.lat) > 90 || Math.abs(point.lng) > 180) return false;
  if (!watch.place) return inSituationArea(point, watch.area);
  return inSelectedPlace(point, watch.place) || !!watch.additionalPlaces?.some(place => inSelectedPlace(point, place));
}
