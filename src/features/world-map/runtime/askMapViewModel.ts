import type { MapResearchPoint, MapResearchSnapshot } from '../../../shared/mapResearch';
import { KIND_LABEL, kmApart, pointKind, pointTime, type HudKind } from './askMapHudModel';

/** The Coverage, Timeline and Relations tabs of Ask Map's full view (owner, 29 Nov 2026: the reference's data richness,
 * with real data). Coverage and Timeline read the captured snapshot only; Relations joins the stories on the map to what
 * Unified Memory records they are linked to (server: articleLinks). Pure, so tests can check every number. */

const HOUR = 3_600_000;

// ---------------------------------------------------------------- Coverage

export type CoverageRow = { id: string; name: string; enabled: boolean; loaded: number; lastDay: number; newest: number | null; sources: number; note?: string };
export type CoverageGroup = { kind: HudKind; label: string; records: number; rows: CoverageRow[] };
export type CoverageModel = { groups: CoverageGroup[]; quiet: CoverageRow[]; off: CoverageRow[]; notices: string[] };

/** The captured records of each layer. A story can be in several news layers (its topic and its region): `layersOf`
 * names them all; without it, a record counts in the one layer the capture gives it. */
export function recordsByLayer(snapshot: MapResearchSnapshot | null, layersOf: ReadonlyMap<string, readonly string[]> = new Map()) {
  const byLayer = new Map<string, MapResearchPoint[]>();
  for (const point of snapshot?.points || []) for (const id of layersOf.get(point.id) || [point.layerId]) { const held = byLayer.get(id); if (held) held.push(point); else byLayer.set(id, [point]); }
  return byLayer;
}
/** Every layer Ask Map can read: what is on with records (by what its records are), on with none, and off. */
export function coverageModel(snapshot: MapResearchSnapshot | null, capturedAt: number, layersOf?: ReadonlyMap<string, readonly string[]>): CoverageModel {
  const points = snapshot?.points || [], layers = snapshot?.layers || [];
  const byLayer = recordsByLayer(snapshot, layersOf);
  const groups = new Map<HudKind, CoverageRow[]>([['stories', []], ['events', []], ['places', []]]), quiet: CoverageRow[] = [], off: CoverageRow[] = [];
  for (const layer of layers) {
    const held = byLayer.get(layer.id) || [], times = held.map(pointTime).filter((time): time is number => time !== null);
    const row: CoverageRow = { id: layer.id, name: layer.name, enabled: layer.enabled, loaded: layer.loaded, lastDay: times.filter(time => time > capturedAt - 24 * HOUR && time <= capturedAt).length,
      newest: times.length ? Math.max(...times) : null, sources: new Set(held.map(point => point.source).filter(Boolean)).size, ...(layer.note ? { note: layer.note } : {}) };
    if (!layer.enabled) off.push(row);
    else if (!layer.loaded) quiet.push(row);
    else {
      // Records can sit in more than one news layer: the layer's own kind decides when none is its first layer.
      const kinds = held.map(pointKind), kind: HudKind = layer.id.startsWith('news') ? 'stories' : kinds.includes('events') ? 'events' : 'places';
      groups.get(kind)!.push(row);
    }
  }
  const largest = (a: CoverageRow, b: CoverageRow) => b.loaded - a.loaded || a.name.localeCompare(b.name), byName = (a: CoverageRow, b: CoverageRow) => a.name.localeCompare(b.name);
  return { groups: [...groups].filter(([, rows]) => rows.length).map(([kind, rows]) => ({ kind, label: KIND_LABEL[kind], records: points.filter(point => pointKind(point) === kind).length, rows: rows.sort(largest) })),
    quiet: quiet.sort(byName), off: off.sort(byName), notices: [...(snapshot?.notices || [])] };
}

// ---------------------------------------------------------------- Timeline

export type TimelineSpan = 24 | 72 | 168;
export type TimelineBucket = { start: number; stories: number; events: number };
export type TimelineModel = { start: number; end: number; step: number; buckets: TimelineBucket[]; total: number; undated: number; older: number; peak: number };
const STEP_HOURS: Record<TimelineSpan, number> = { 24: 1, 72: 3, 168: 6 };

/** Dated stories and events per step before the capture (whole hours). Undated and older records are counted apart. */
export function timelineModel(snapshot: MapResearchSnapshot | null, capturedAt: number, span: TimelineSpan): TimelineModel {
  const step = STEP_HOURS[span] * HOUR, end = Math.floor(capturedAt / HOUR) * HOUR + HOUR, start = end - span * HOUR;
  const buckets: TimelineBucket[] = Array.from({ length: span * HOUR / step }, (_, index) => ({ start: start + index * step, stories: 0, events: 0 }));
  let total = 0, undated = 0, older = 0;
  for (const point of snapshot?.points || []) {
    const time = pointTime(point);
    if (time === null) { undated++; continue; }
    if (time < start) { older++; continue; }
    if (time >= end) continue;
    buckets[Math.floor((time - start) / step)][pointKind(point) === 'stories' ? 'stories' : 'events']++; total++;
  }
  return { start, end, step, buckets, total, undated, older, peak: Math.max(0, ...buckets.map(bucket => bucket.stories + bucket.events)) };
}
/** The records of a time window, newest first. */
export function recordsBetween(snapshot: MapResearchSnapshot | null, from: number, to: number): MapResearchPoint[] {
  return (snapshot?.points || []).flatMap(point => { const time = pointTime(point); return time !== null && time >= from && time < to ? [{ point, time }] : []; })
    .sort((a, b) => b.time - a.time).map(entry => entry.point);
}

// ---------------------------------------------------------------- Relations

export type RelationStory = { id: string; title: string; source?: string; place?: string; lat: number; lng: number; at: number | null };
export type SharedLink = { id: string; label: string; kind: string; reviewStatus: string; relations: string[]; stories: string[]; total: number };
export type RelationGroup = { id: string; label: string; kind: string; reviewStatus: string; stories: RelationStory[]; places: number; lines: Array<[RelationStory, RelationStory]> };
export const RELATION_PLACES = 14;

/** The shortest set of lines that joins these places (Prim). The lines say "these stories share this"; they carry no
 * order and no direction. */
export function joinPlaces(stories: readonly RelationStory[]): Array<[RelationStory, RelationStory]> {
  const places = [...new Map(stories.map(story => [`${story.lat.toFixed(2)},${story.lng.toFixed(2)}`, story])).values()].slice(0, RELATION_PLACES);
  if (places.length < 2) return [];
  const inTree = [places[0]], rest = places.slice(1), lines: Array<[RelationStory, RelationStory]> = [];
  while (rest.length) {
    let best = { from: inTree[0], index: 0, km: Infinity };
    for (const from of inTree) rest.forEach((to, index) => { const km = kmApart(from.lat, from.lng, to.lat, to.lng); if (km < best.km) best = { from, index, km }; });
    const [next] = rest.splice(best.index, 1);
    lines.push([best.from, next]); inTree.push(next);
  }
  return lines;
}

/** Memory's shared links over the stories on the map: only things at least two stories here link to. */
export function relationGroups(shared: readonly SharedLink[], stories: readonly RelationStory[]): RelationGroup[] {
  const byKey = new Map(stories.map(story => [story.id, story]));
  return shared.flatMap(link => {
    const held = link.stories.flatMap(key => byKey.get(key) || []).sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
    if (held.length < 2) return [];
    const lines = joinPlaces(held);
    return [{ id: link.id, label: link.label, kind: link.kind, reviewStatus: link.reviewStatus, stories: held, places: new Set(held.map(story => `${story.lat.toFixed(2)},${story.lng.toFixed(2)}`)).size, lines }];
  });
}

/** The few links worth showing beside the globe itself: people, organisations and events before topics, each in at least
 * two places (a line needs two ends), most stories first. Places are left out: the globe already shows those. */
export function leadingRelations(groups: readonly RelationGroup[], limit = 4): RelationGroup[] {
  const rank = (group: RelationGroup) => group.kind === 'topic' ? 1 : 0;
  return groups.filter(group => group.kind !== 'place' && group.lines.length > 0)
    .sort((a, b) => rank(a) - rank(b) || b.stories.length - a.stories.length || b.places - a.places || a.label.localeCompare(b.label)).slice(0, limit);
}

/** The middle of some places on the globe (their mean direction), or null when they surround it. */
export function placesCentre(places: ReadonlyArray<{ lat: number; lng: number }>): { lat: number; lng: number } | null {
  const rad = Math.PI / 180; let x = 0, y = 0, z = 0;
  for (const place of places) { x += Math.cos(place.lat * rad) * Math.cos(place.lng * rad); y += Math.cos(place.lat * rad) * Math.sin(place.lng * rad); z += Math.sin(place.lat * rad); }
  if (!places.length || Math.hypot(x, y, z) / places.length < .15) return null;
  return { lat: Math.atan2(z, Math.hypot(x, y)) / rad, lng: Math.atan2(y, x) / rad };
}
