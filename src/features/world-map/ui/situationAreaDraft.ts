import { watchPlaces, placeKey, type SituationPlace } from '../contracts/situationPlace';
import { watchCamera } from './situationCoverage';
import { inSituationArea, situationAreaSchema, type SituationArea } from '../contracts/situationFilter';
import { WORLD_MAP_INITIAL_RANGE } from './mapCameraDefaults';
import { editWatchedScene, withSituationWatch, worldSceneSchema, type WorldScene } from './worldScenes';

type Edge = keyof SituationArea;
type Camera = NonNullable<WorldScene['camera']>;
export type AreaFields = Record<Edge, string>;
export type AreaDraft = { fields: AreaFields; camera?: Camera };
export type AreaReview = { area: SituationArea | null; error?: string; invalid?: Edge[] };

export function areaFields(area?: SituationArea | null): AreaFields {
  const field = (side: Edge) => area ? String(area[side]) : '';
  return { north: field('north'), south: field('south'), west: field('west'), east: field('east') };
}

/** Keep the user's intermediate strings intact. An empty field must never become a zero degree edge. */
export function reviewArea(fields: AreaFields): AreaReview {
  const number = (key: Edge) => {
    const value = fields[key].trim().replace('−', '-').replace(',', '.');
    return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) ? Number(value) : NaN;
  };
  const north = number('north'), south = number('south'), west = number('west'), east = number('east');
  const invalid = (Object.keys(fields) as Edge[]).filter(key =>
    !(Math.abs(number(key)) <= (key === 'north' || key === 'south' ? 90 : 180)));
  if (invalid.length) return { area: null, invalid, error: 'Use signed degrees from −90 to 90 for latitude and −180 to 180 for longitude.' };
  if (north <= south) return { area: null, invalid: ['north', 'south'], error: 'North latitude must be greater than south latitude.' };
  const parsed = situationAreaSchema.safeParse({ north, south, west, east });
  if (!parsed.success) return { area: null, invalid: ['west', 'east'], error: 'Choose different west and east edges. Use −180 to 180 for all longitudes.' };
  return { area: parsed.data };
}

export function sameArea(a: SituationArea, b: SituationArea) {
  const sameLongitude = (x: number, y: number) => x === y || Math.abs(x - y) === 360;
  return sameLongitude(a.west, b.west) && sameLongitude(a.east, b.east) && a.south === b.south && a.north === b.north;
}

export const longitudeSpan = (area: SituationArea) => area.east - area.west + (area.west > area.east ? 360 : 0);

/** Go to the area must still land inside a manually selected watch. Range is only an
 * approximate framing distance. The four chosen bounds, not that estimate, drive matching. */
export function areaCamera(area: SituationArea) {
  const lat = (area.south + area.north) / 2;
  const span = longitudeSpan(area), middle = area.west + span / 2;
  const halfKm = Math.max(area.north - area.south, span * Math.cos(lat * Math.PI / 180)) * 111 / 2;
  return { lat, lng: middle > 180 ? middle - 360 : middle,
    range: Math.max(1_000, Math.min(WORLD_MAP_INITIAL_RANGE, Math.round(halfKm * 1000 / .6))) };
}

/** A change of geography cannot move operator evidence into the new area. The form
 * explicitly offers a separate situation when the existing one has verified stories. */
export function editSituationArea(scene: WorldScene, name: string, words: string[], question: string,
  area: SituationArea, camera?: Camera, now = new Date(), selected?: SituationPlace[]) {
  const prior = scene.watch;
  if (!prior) throw Error('Choose a saved situation to edit.');
  if (sameArea(area, prior.area) && (!selected || samePlaces(watchPlaces(prior), selected)))
    return editWatchedScene(scene, name, words, question, now);
  const framed = selected?.length ? watchCamera(selected) : camera && inSituationArea(camera, area) ? camera : areaCamera(area);
  const changes = { area, words, ...placeSelection(selected || []), ...(question.trim() && { question: question.trim() }) };
  if (prior.verified.length) {
    const stamp = now.toISOString();
    return worldSceneSchema.parse({ ...scene, id: crypto.randomUUID(), name: name.trim(), savedAt: stamp, camera: framed,
      watch: { ...changes, verified: [], createdAt: stamp, startedFrom: { kind: 'view', id: scene.id, title: scene.name } } });
  }
  // Pass the intact scene to keep the previous check time in the revision calculation.
  const { answer: _answer, checkedAt: _at, question: _question, place: _place, additionalPlaces: _others, ...watch } = prior;
  return withSituationWatch({ ...scene, camera: framed, name: name.trim() }, { ...watch, ...changes }, now);
}

export function samePlaces(a: SituationPlace[], b: SituationPlace[]) {
  return a.length === b.length && a.every((place, i) => placeKey(place) === placeKey(b[i]) && sameArea(place.area, b[i].area));
}
export function placeSelection(selected: SituationPlace[]) {
  return selected.length ? { place: selected[0], ...(selected.length > 1 && {additionalPlaces: selected.slice(1)}) } : {};
}
