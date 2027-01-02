import type { FrontlineEdition } from './frontlineArchive';

import { inSituationArea, type SituationArea } from '../contracts/situationFilter';

export type ReplayArea = SituationArea & { additionalPlaces?: {area: SituationArea}[] };
export type ConflictScope = { name: string; sceneId?: string; area?: ReplayArea };
export type ReplaySelection =
  | { editions: FrontlineEdition[]; index: number; scope?: undefined }
  | { editions: {date: string}[]; index: number; scope: ConflictScope };

// Month ends are playback cursors, never assertions that an event occurred.
// The pinned GED 26.1 release covers 1989–2025. The globe reads one year at
// a time and reuses it across that year's monthly steps.
export function conflictReplay(scope: ConflictScope): ReplaySelection {
  const editions = Array.from({length: 37 * 12}, (_, i) => ({
    date: new Date(Date.UTC(1989, i + 1, 0)).toISOString().slice(0,10),
  }));
  return {scope, editions, index:editions.length-1};
}

export function inReplayArea(point: {lat:number;lng:number}, area?: ReplayArea) {
  return !area || inSituationArea(point, area) || Boolean(area.additionalPlaces?.some(place => inSituationArea(point, place.area)));
}
export const controlInk = '#ff897c';
export const contestedInk = '#ffcf72';
export const replayDayEnd = (day: string) => new Date(day + 'T23:59:59.999Z');

/** Only actual dated snapshots are selectable. No interpolation across missing days. */
export function editionOnOrBefore(editions: readonly {date:string}[], day: string) {
  let index = -1;
  for (let i = 0; i < editions.length && editions[i].date <= day; i++) index = i;
  return index;
}

/** This view never changes a saved layer choice. Hide objects whose positions cannot be replayed. */
export function historicalLayers(active: Record<string, boolean>) {
  const layers: Record<string, boolean> = {};
  for (const [id, enabled] of Object.entries(active)) {
    layers[id] = enabled && (/^news/.test(id) || ['worldCountryBorders','worldRegionBorders','labels','hybrid','performanceMode'].includes(id));
  }
  layers.worldConflictEvents = true;
  return layers;
}

/** Conflict records are final estimates. Only display events that have ended
 * by the cursor. Reject incomplete dates and retained results from another year. */
export function occurredBy(detail: Record<string, string>, day: string) {
  const end = (detail.dateEnd || detail.date || '').slice(0, 10);
  const start = (detail.date || '').slice(0, 10);
  const valid = (date: string) => {
    const time = Date.parse(date + 'T00:00:00Z');
    return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(time) && new Date(time).toISOString().startsWith(date);
  };
  return start.slice(0, 4) === day.slice(0, 4) && valid(start) && valid(end) && end >= start && end <= day;
}
