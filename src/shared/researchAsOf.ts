/** Research "as of" a date (owner, 7 Dec 2026: research tools that stop at a date; an "as of" date in Feed, Intel Search
 * and Report Studio). One calendar day in the operator's time zone ends the evidence. The app's own tools (Feed search
 * and reads, Unified Memory search and reads, filings and price history) return only what was known by the end of that
 * day. The model's own public web search cannot be limited this way, so every cited source on the answer that is dated
 * later, or not dated, is named there. Nothing is removed from Memory or rewritten. Pure; no model, provider or store. */

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The day and the first instant after it, in the operator's time zone. */
export interface AsOfBounds { day: string; end: number; timeZone: string }

/** A calendar day (YYYY-MM-DD) that exists and is not after today in that zone, or undefined. */
export function validAsOfDay(value: unknown, now = Date.now(), timeZone = 'UTC'): string | undefined {
  if (typeof value !== 'string' || !DAY.test(value.trim())) return undefined;
  const day = value.trim(), at = Date.parse(day + 'T00:00:00Z');
  if (!Number.isFinite(at) || new Date(at).toISOString().slice(0, 10) !== day) return undefined;
  return day <= zoneDay(now, timeZone) ? day : undefined;
}

/** The calendar day of an instant in a time zone (YYYY-MM-DD). */
export function zoneDay(at: number, timeZone: string): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(at).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Local midnight that starts a calendar day in a zone, daylight-saving changes included. */
function dayStart(day: string, timeZone: string): number {
  const wall = Date.parse(day + 'T00:00:00Z');
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  let instant = wall;
  for (let step = 0; step < 4; step++) {
    const p = Object.fromEntries(formatter.formatToParts(instant).map(part => [part.type, part.value]));
    instant += wall - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  }
  return instant;
}

export function asOfBounds(day: string, timeZone: string): AsOfBounds {
  const next = new Date(Date.parse(day + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10);
  return { day, end: dayStart(next, timeZone), timeZone };
}

/** The first instant of the as-of day, for a range that ends with it. */
export const asOfDayStart = (bounds: AsOfBounds) => dayStart(bounds.day, bounds.timeZone);

export type KnownBy = 'within' | 'after' | 'undated';

/** Was a source with this date known by the end of the as-of day? A plain calendar day is compared as a day (a source
 * dated on the as-of day counts as known by it); a timestamp is compared as an instant. A missing date is "undated":
 * its age is unknown, so research tools withhold it and the answer names it. */
export function knownBy(date: string | null | undefined, bounds: AsOfBounds): KnownBy {
  const text = typeof date === 'string' ? date.trim() : '';
  if (!text) return 'undated';
  if (DAY.test(text)) return text <= bounds.day ? 'within' : 'after';
  const at = Date.parse(text);
  if (!Number.isFinite(at)) return 'undated';
  return at < bounds.end ? 'within' : 'after';
}

/** The date a Unified Memory record became known: its source's publication date, or else when the app first recorded it. */
export function memoryKnownDate(object: { metadata?: Record<string, unknown> | null; createdAt?: string }): string | undefined {
  const published = object.metadata?.publishedAt;
  if (typeof published === 'string' && Number.isFinite(Date.parse(published.trim()))) return published.trim();
  return typeof object.createdAt === 'string' && object.createdAt ? object.createdAt : undefined;
}

/** A record known by the date but changed after it may carry later text. */
export function changedAfter(object: { updatedAt?: string }, bounds: AsOfBounds): boolean {
  const at = typeof object.updatedAt === 'string' ? Date.parse(object.updatedAt) : NaN;
  return Number.isFinite(at) && at >= bounds.end;
}

/** "30 Nov 2026" for a calendar day, read as that day wherever the viewer is. */
export function asOfWords(day: string): string {
  const at = Date.parse(day + 'T12:00:00Z');
  return Number.isFinite(at) ? new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : day;
}

/** What the model is told when a turn runs as of a date. */
export function asOfInstruction(bounds: AsOfBounds): string {
  const words = asOfWords(bounds.day);
  return `AS OF ${words} (end of ${bounds.day}, ${bounds.timeZone}): answer with what was known by the end of that day. `
    + 'Feed, Memory, filings and price-history tools return only sources dated by then; later and undated sources are withheld and counted. '
    + 'Live quotes, live scores, the current map and plugins are not available in this turn. '
    + `Your own public web search cannot be limited by date: cite a web page only when it shows a publication date on or before ${words}, and say when a date is not shown. `
    + 'Do not use knowledge of later events. The answer names every cited source dated after that day, or not dated.';
}
