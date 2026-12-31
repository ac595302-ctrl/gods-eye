import type { MapResearchPoint, MapResearchSnapshot } from '../../../shared/mapResearch';
import { isSignalPoint } from './mapResearchRows';

/** What Ask Map's full view shows on its Map tab, from the captured snapshot the question will use (owner, 29 Nov 2026:
 * the map is the core and Ask Map builds its interface around it). Nothing runs a model; the questions only fill the
 * composer. The other tabs' models are in askMapViewModel.ts.
 *
 * One overview instead of several cards that repeated per-layer counts: records are counted by kind (stories from the
 * news layers, dated events, and undated places such as cameras and sites), so a layer with many cameras cannot read as
 * most of the map; publishers and newest signals come from stories and events only. The snapshot holds every record
 * on the map (nothing bounds it by place), so a regional view also counts what lies near its centre. */

export type HudBar = { label: string; value: number };
export type HudKind = 'stories' | 'events' | 'places';
export type HudSignal = { id: string; title: string; source?: string; image?: string; lat: number; lng: number; at: number | null };
export type HudModel = {
  records: number; layersOn: number; layersTotal: number;
  /** Records within about `nearKm` of the view centre, for a regional view; null from orbit. */
  near: number | null; nearKm: number | null;
  /** Records by kind, in a fixed order, kinds with none left out. */
  kinds: Array<{ kind: HudKind; label: string; value: number }>;
  signals: HudSignal[];
  /** Dated stories and events on the map (small earthquakes and fire detections aside), of which `signals` are the newest. */
  signalTotal: number;
  /** Records per hour for the 24 hours before capture (only records with a date). */
  hours: number[]; dated: number;
  /** Of `hours`, the stories; the rest are events. */
  storyHours: number[];
  /** Publishers of the stories on the map, most stories first (three at most). */
  publishers: HudBar[];
  questions: string[];
};

/** Signals kept for the list behind "more signals". */
export const HUD_SIGNALS = 60;
const HOUR = 3_600_000;
export const KIND_LABEL: Record<HudKind, string> = { stories: 'Stories', events: 'Events', places: 'Places' };
export const pointTime = (point: MapResearchPoint) => { const value = point.date ? Date.parse(point.date) : NaN; return Number.isFinite(value) ? value : null; };
export const pointKind = (point: MapResearchPoint): HudKind => point.layerId.startsWith('news') ? 'stories' : pointTime(point) !== null ? 'events' : 'places';
export const kmApart = (lat1: number, lng1: number, lat2: number, lng2: number) => {
  const rad = Math.PI / 180, a = Math.sin((lat2 - lat1) * rad / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lng2 - lng1) * rad / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
};

export function askMapHudModel(snapshot: MapResearchSnapshot | null, capturedAt: number): HudModel {
  const points = snapshot?.points || [], layers = snapshot?.layers || [];
  const on = layers.filter(layer => layer.enabled && layer.loaded > 0);
  const at = pointTime, kindOf = pointKind;
  const counts: Record<HudKind, number> = { stories: 0, events: 0, places: 0 };
  const hours = Array.from({ length: 24 }, () => 0), storyHours = Array.from({ length: 24 }, () => 0); let dated = 0;
  const start = Math.floor(capturedAt / HOUR) * HOUR - 23 * HOUR;
  const publishers = new Map<string, number>();
  for (const point of points) {
    const kind = kindOf(point); counts[kind]++;
    if (kind === 'stories' && point.source) publishers.set(point.source, (publishers.get(point.source) || 0) + 1);
    const time = at(point);
    if (time === null || time < start || time >= start + 24 * HOUR) continue;
    const hour = Math.floor((time - start) / HOUR);
    hours[hour]++; dated++; if (kind === 'stories') storyHours[hour]++;
  }
  // Newest stories and events; a record with a picture leads among equals, so the column shows what it can. A publisher's
  // time that has not come yet is not "newest".
  const reports = points.filter(point => kindOf(point) !== 'places' && at(point) !== null && at(point)! <= capturedAt + 5 * 60_000 && isSignalPoint(point));
  const signals = [...reports].sort((a, b) => (at(b) ?? 0) - (at(a) ?? 0) || Number(Boolean(b.image)) - Number(Boolean(a.image))).slice(0, HUD_SIGNALS)
    .map(point => ({ id: point.id, title: point.title, source: point.source, image: point.image, lat: point.lat, lng: point.lng, at: at(point) }));
  // Near the view: the camera's range as a radius (about what a tilted regional view shows), up to 3,000 km.
  const camera = snapshot?.camera, range = camera?.range;
  const nearKm = camera && typeof range === 'number' && range > 0 && range <= 3_000_000 ? Math.max(1, Math.round(range / 1000)) : null;
  const near = nearKm === null || !camera ? null : points.filter(point => kmApart(camera.lat, camera.lng, point.lat, point.lng) <= nearKm).length;
  // Questions name layers that report dated records (stories, events), the largest first, never camera groups.
  const reporting = new Map<string, number>();
  for (const point of points) if (at(point) !== null) reporting.set(point.layerId, (reporting.get(point.layerId) || 0) + 1);
  const asked = on.filter(layer => reporting.has(layer.id)).sort((a, b) => (reporting.get(b.id) || 0) - (reporting.get(a.id) || 0) || a.name.localeCompare(b.name));
  const [first, second] = asked;
  const questions = ['What is happening in this view right now?'];
  if (first) questions.push(`Summarize the ${first.name} records on the map.`);
  // A question about the view, not about whichever headline came last (30 Nov 2026: it suggested a lurid one).
  if (counts.stories > 4) questions.push('Which places have the most reporting, and what is it about?');
  if (first && second) questions.push(`How do ${first.name} and ${second.name} relate here?`);
  else questions.push('What changed here in the last 24 hours?');
  return {
    records: points.length, near, nearKm, layersOn: on.length, layersTotal: layers.length,
    kinds: (['stories', 'events', 'places'] as const).filter(kind => counts[kind] > 0).map(kind => ({ kind, label: KIND_LABEL[kind], value: counts[kind] })),
    signals, signalTotal: reports.length, hours, storyHours, dated,
    publishers: [...publishers].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([label, value]) => ({ label, value })),
    questions: questions.slice(0, 4),
  };
}
