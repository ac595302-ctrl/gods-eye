import {usdForecast,type ForecastRow} from '../../shared/earningsForecast';
import { WindowCache } from '../../../../platform/windowCache';

export type Figure = { kind: 'eps' | 'revenue' | 'guidance'; value?: number; unit?: string; basis: string; sentence: string };
export type Comparison = { figure: Figure; consensus: number; difference: number; outcome: 'beat' | 'miss' | 'in line' };
export type Segment = { start: number; end: number; text: string };
export type Snapshot = { reportDate: string; epsAverage: number | null; revenueAverage: number | null; revenueLow: number | null; revenueHigh: number | null; observedAt: string; source: string };
export type RevenueComparison = { reported: number; consensus: number; difference: number; outcome: 'beat' | 'miss' | 'in line'; observedAt: string; source: string; sentence: string };
export type Release = { state: 'found'; filing: { accession: string; url: string; indexUrl: string; acceptedAt: string; filedDate: string }; document: string | null; figures: Figure[]; webcasts: string[]; comparisons: Comparison[]; revenue?: RevenueComparison | null; objectId?: string; callId?: string };
export type Room = { symbol: string; date: string; company: string; consensus: number | null; cik?: string; consensusSnapshot?: Snapshot | null; kept?: boolean;
  release: Release | { state: 'reading' | 'waiting' | 'no_registration' | 'unavailable'; note: string; checkedAt?: string };
  transcript: { objectId: string; segments: Segment[]; savedAt?: string; provider?: string } | null; earlier: Array<{ objectId: string; label: string; date?: string }> };
export type Call = ForecastRow & { symbol: string; name: string; date: string; isoDate?: string; epsEst?: string; noOfEsts?: string; time?: string; fiscalQuarterEnding?: string; lastYearEPS?: string; marketCap?: string; source?: string; retrievedAt?: string };

export const callDay = (call: Call) => call.isoDate || call.date;
const keyOf = (call: Call) => `${call.symbol}:${callDay(call)}`;
/** The rooms read in this visit, so going back to one shows it at once. Transcripts are not here: Memory holds them. */
const rooms = new WindowCache<Room>('call-rooms', 60, 2 ** 20, true);
export const shownRoom = (call: Call) => rooms.get(keyOf(call)) || null;

/** Reads a call's room. `kept` asks only for what Memory holds, which answers at once; without it the server reads the
 * filings and the consensus. */
export async function readRoom(call: Call, signal: AbortSignal, kept = false): Promise<Room> {
  const response = await fetch(`/api/stock-desk/earnings/${encodeURIComponent(call.symbol)}/room?date=${callDay(call)}&consensus=${encodeURIComponent(usdForecast(call)??'')}&company=${encodeURIComponent(call.name || call.symbol)}${kept ? '&kept=1' : ''}`, { credentials: 'same-origin', signal });
  const body = await response.json().catch(() => null) as Room | null;
  if (!body?.release) throw Error('This call could not be read.');
  if (!kept) { rooms.set(keyOf(call), { ...body, transcript: null }); }
  return body;
}

/** Reads the next rooms of the day in the background, two at a time, so that opening one of them is immediate. */
export async function warmRooms(calls: Call[], signal: AbortSignal) {
  const queue = calls.filter((call) => !rooms.has(keyOf(call))).slice(0, 4);
  await Promise.all([0, 1].map(async () => { for (let call = queue.shift(); call && !signal.aborted; call = queue.shift()) await readRoom(call, signal).catch(() => undefined); }));
}

/** The text of a passage in parts: the amounts of money and the percentages in it are marked, nothing is changed. */
export function figureParts(text: string): Array<{ text: string; figure: boolean }> {
  return text.split(/(\$\s?\d[\d,]*(?:\.\d+)?(?:\s(?:billion|million|trillion))?|\d+(?:\.\d+)?\s?(?:%|percent\b))/gi).map((part, index) => ({ text: part, figure: index % 2 === 1 })).filter((part) => part.text);
}

/** Monday to Friday from today, and every other day that has a call. */
export function callDays(calls: Call[], today: string, extra = ''): Array<{ day: string; count: number }> {
  const counts = new Map<string, number>(), at = new Date(`${today}T12:00:00Z`);
  while (counts.size < 5) { if (at.getUTCDay() % 6) counts.set(at.toISOString().slice(0, 10), 0); at.setUTCDate(at.getUTCDate() + 1); }
  if (extra) counts.set(extra, 0);
  for (const call of calls) counts.set(callDay(call), (counts.get(callDay(call)) || 0) + 1);
  return [...counts].map(([day, count]) => ({ day, count })).sort((a, b) => a.day.localeCompare(b.day));
}

/** Where the dates of these calls come from, as each row says; nothing when no row says it. */
export function datesFrom(calls: Call[]): string {
  const names = [...new Set(calls.flatMap((call) => call.source?.replace(/\s+earnings calendar$/i, '').trim() || []))].sort();
  return names.length ? `Results dates from ${names.join(' and ')}` : '';
}

/** The days under the month they are in, in order. The year is said only when it is not this one. */
export function callMonths(days: Array<{ day: string; count: number }>, today = new Date()): Array<{ id: string; name: string; days: Array<{ day: string; count: number }> }> {
  const months: Array<{ id: string; name: string; days: Array<{ day: string; count: number }> }> = [];
  for (const item of days) {
    const id = item.day.slice(0, 7), at = new Date(item.day + 'T12:00:00'), last = months[months.length - 1];
    if (last?.id === id) last.days.push(item);
    else months.push({ id, name: at.toLocaleDateString('en-US', { month: 'long', ...(at.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) }), days: [item] });
  }
  return months;
}
