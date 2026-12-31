import type { SituationCoverage } from '../contracts/situationCoverage';
import { inWatchArea, type SituationPlace } from '../contracts/situationPlace';
import type { NewsGeoPoint } from '../runtime/geographic-data/newsGeoExtraction';
import { newsPointDateIsAhead, newsPointRecordedDate } from '../runtime/recordedNewsDate';
import { isSituationStory, matchesSituationStory, matchesSituationWords, type SituationWatch } from './situation';

const delta = (lng: number, from: number) => ((lng - from + 540) % 360) - 180;
const timeOf = (point: NewsGeoPoint) => Date.parse(newsPointRecordedDate(point) || '') || 0;
const has = (point: NewsGeoPoint, terms: string[]) =>
  [point.title, point.summary].some(text => text && matchesSituationWords(text, terms));

/** These points retain their own source-supported locations and are display context only.
 * They do not change the bounds, verification eligibility, alert matching or citations. */
export function outsideSituation(point: NewsGeoPoint, watch: SituationWatch, terms: string[]) {
  return Boolean(watch.place && terms.length && isSituationStory(point) && !point.pinned &&
    point.geoMethod !== 'manual-pin' && !newsPointDateIsAhead(point) && !inWatchArea(point, watch) &&
    point.canonicalArticleId && point.canonicalRevisionId && has(point, terms) &&
    (!watch.words.length || has(point, watch.words)));
}

export function visibleSituationEditions(live: readonly NewsGeoPoint[], watch: SituationWatch, terms: string[]) {
  const records = new Map<string, Set<string>>();
  let partial = false;
  for (const point of live) {
    const id = point.canonicalArticleId;
    if (!id || !/^news_article_[0-9a-f]{24}$/.test(id) ||
        point.privateSourceType || point.pinned || point.sourceType === 'custom-layer') continue;
    if (!inWatchArea(point, watch) && (!terms.length || !matchesSituationWords([point.title, point.summary].join(' '), terms))) continue;
    if (!records.has(id) && records.size === 120) { partial = true; continue; }
    if (!records.has(id)) records.set(id, new Set());
    records.get(id)!.add(point.canonicalRevisionId || '');
  }
  const ids = [...records.keys()].sort();
  return { ids, records, partial, key: JSON.stringify(ids.map(id => [id, ...[...records.get(id)!].sort()])) };
}

export function contributingSources(data: SituationCoverage) {
  return new Set([data.pin.sourceId, ...data.articles.map(item => item.sourceId),
    ...(data.checked || []).map(item => item.sourceId), ...data.media.map(item => item.sourceId),
    ...(data.pinnedMedia || []).map(item => item.sourceId)].filter((id): id is string => !!id));
}

export function refusedEditions(records: ReadonlyMap<string, ReadonlySet<string>>, data: SituationCoverage) {
  const denied = new Set<string>();
  for (const row of data.checked || []) for (const revision of records.get(row.id) || []) {
    if (row.revision !== revision) denied.add(row.id + '/' + revision);
  }
  return denied;
}

/** The same current edition must not paint two markers if the map and the local Feed index used
 * different cache IDs. A returned current revision supersedes an older point even if unresolved. */
export function combineSituationPoints(live: NewsGeoPoint[], admission: SituationCoverage | undefined,
  extra: NewsGeoPoint[], retired?: ReadonlySet<string>) {
  if (!admission?.articles.length && !admission?.checked?.length && !retired?.size) return live;
  const checked = new Map<string, string | null>();
  for (const item of admission?.checked || []) checked.set(item.id, item.revision);
  const ids = new Set(admission?.articles.map(row => row.article.canonicalArticleId));
  const urls = new Set(admission?.articles.map(row => row.article.link));
  const keys = new Set(extra.map(row => row.id));
  return [...extra, ...live.filter(row => row.pinned || row.privateSourceType || row.sourceType === 'custom-layer' ||
    !retired?.has(row.canonicalArticleId + '/' + (row.canonicalRevisionId || '')) &&
    !keys.has(row.id) && !(row.canonicalArticleId && ids.has(row.canonicalArticleId)) &&
    !(row.canonicalArticleId && checked.has(row.canonicalArticleId) && checked.get(row.canonicalArticleId) !== row.canonicalRevisionId) && !(row.url && urls.has(row.url)))];
}

export function focusedReporting(points: NewsGeoPoint[], watch: SituationWatch, terms: string[]) {
  const local: NewsGeoPoint[] = [], related: NewsGeoPoint[] = [];
  for (const point of points) {
    if (matchesSituationStory(point, watch) && !newsPointDateIsAhead(point)) local.push(point);
    else if (outsideSituation(point, watch, terms)) related.push(point);
  }
  related.sort((a, b) => timeOf(b) - timeOf(a));
  return { points: [...local, ...related], related };
}

/** Frame nearby corroborating locations without letting a distant reference zoom a city
 * out to a whole hemisphere. Longitude offsets stay local across the international date line. */
export function situationFrame(place: SituationPlace, related: readonly NewsGeoPoint[], more?: readonly SituationPlace[]) {
  if (more?.length) return watchCamera([place, ...more]);
  let west = -((place.area.east - place.area.west + 360) % 360) / 2, east = -west;
  let { north, south } = place.area;
  const scale = Math.max(.08, Math.cos(place.lat * Math.PI / 180));
  const maxDistance = place.kind === 'country' ? 2_100 : place.kind === 'region' ? 700 : 160;
  let count = 0;
  for (const point of related) {
    if (point.geoPrecision === 'region' || point.needsAIReview || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) continue;
    const offset = delta(point.lng, place.lng);
    if (Math.hypot(point.lat - place.lat, scale * offset) * 111 > maxDistance) continue;
    west = Math.min(west, offset); east = Math.max(east, offset);
    north = Math.max(north, point.lat); south = Math.min(south, point.lat);
    count++;
  }
  if (!count || place.range >= 10_000_000) return null;
  return { lat: (south + north) / 2, lng: delta(place.lng + (west + east) / 2, 0),
    range: Math.min(10_000_000, Math.max(place.range, Math.ceil(111_200 * Math.max(1.72 * (north - south), 1.45 * scale * (east - west))))) };
}

export type SituationSuggestion = { key: string; point: NewsGeoPoint; publishers: number };

/** Current, unmodified news only. One publisher repeating a story is not corroboration.
 * Keep distinct from operator watches: nothing is saved until they choose Save and watch. */
export function suggestedSituations(points: readonly NewsGeoPoint[], now = Date.now()): SituationSuggestion[] {
  const groups = new Map<string, { point: NewsGeoPoint; publishers: Set<string>; at: number }>();
  for (const point of points.slice(0, 1500)) {
    if (!isSituationStory(point) || !point.canonicalArticleId || !point.canonicalRevisionId || point.pinned || !point.source || !point.locationName) continue;
    const at = Date.parse(newsPointRecordedDate(point, now) || '');
    if (!Number.isFinite(at) || now - at > 7 * 86_400_000 || at > now) continue;
    const title = point.title.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (!point.canonicalStoryId && title.length < 32) continue;
    const key = point.canonicalStoryId || (point.locationName + ':' + title);
    const group = groups.get(key) || { point, publishers: new Set<string>(), at };
    for (const name of [point.source, ...(point.sourceNames || [])]) {
      const label = name?.trim().toLowerCase().replace(/^the /, '').replace(/\s+/g, ' ');
      if (label && !['unified news','news','unknown','news source'].includes(label)) group.publishers.add(label);
    }
    if (at > group.at) { group.at = at; group.point = point; }
    groups.set(key, group);
  }
  return [...groups].filter(([, value]) => value.publishers.size >= 3)
    .sort(([, a], [, b]) => b.publishers.size - a.publishers.size || b.at - a.at)
    .slice(0, 3).map(([key, value]) => ({ key, point: value.point, publishers: value.publishers.size }));
}

export function recordedPlacesCamera(points: readonly {lat:number;lng:number}[]) {
  if (!points.length) return;
  // Site coordinates are point samples. Reuse the date-line-safe fit for
  // their envelope without treating it as a saved watch or evidence.
  const frame=watchCamera(points.map(({lat,lng})=>({
    lat,lng,range:60_000,area:{west:lng,east:lng,south:lat,north:lat},
  })));
  return {...frame,range:Math.min(20_000_000,Math.round(frame.range*1.28))};
}

/** Find the shortest longitude arc covering all the independent boxes. The camera
 * is a presentation choice only. No extra reports are admitted from the gap. */
export function watchCamera(places: readonly Pick<SituationPlace,'area'|'lat'|'lng'|'range'>[]) {
  if (places.length < 1) throw Error('Choose a place first.');
  const {lat, lng, range} = places[0];
  if (places.length === 1) return {lat, lng, range};
  let left = lng, width = Infinity;
  for (const {area} of places) {
    const span = Math.max(...places.map(({area: box}) =>
      (box.west - area.west + 360) % 360 + box.east - box.west + (box.west > box.east ? 360 : 0)));
    if (span < width) { left = area.west; width = span; }
  }
  const south = Math.min(...places.map(p => p.area.south)), north = Math.max(...places.map(p => p.area.north));
  const centre = (north + south) / 2;
  const size = 111_200 * Math.max(1.75 * (north - south), 1.5 * width * Math.cos(centre * Math.PI / 180));
  return {lat: centre, lng: delta(left + Math.min(width, 360) / 2, 0),
    range: Math.min(20_000_000, Math.max(Math.ceil(size), ...places.map(p => p.range)))};
}
