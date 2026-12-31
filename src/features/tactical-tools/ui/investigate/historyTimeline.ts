/**
 * Numbers behind the Page history chart (owner, 13 Dec 2026: the OSINT screen "needs work to really capture attention";
 * one tall bar per year said little). Every archived version is a point by date and by the size the archive stored. The
 * busiest stretch and the largest change in size are worked out from the list itself, so the operator knows which two
 * versions are worth comparing first. Nothing here is a guess: no version, date or size is added or smoothed.
 */
import { MONTHS } from '../../runtime/readableDates';
export type HistoryCapture = { timestamp: string; status: string; length: number };
export type HistoryKind = 'page' | 'moved' | 'error';
export type HistoryPoint = { timestamp: string; time: number; length: number; kind: HistoryKind };
export type HistoryRange = 'all' | 'year' | 'busiest';
export type HistoryWindow = { from: number; to: number; count: number };
export type HistoryChange = { from: HistoryPoint; to: HistoryPoint; ratio: number };
/** One axis mark. `presence` (0 to 1) is how much of it shows: a level of marks fades in as a zoom spreads it apart. */
export type HistoryTick = { time: number; label: string; major: boolean; presence: number };

const DAY = 86_400_000;

/** 'YYYYMMDDhhmmss' as milliseconds (UTC, as the archive records it); null when it is not a capture time. */
export function captureTime(timestamp: string): number | null {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(timestamp);
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match.map(Number);
  const time = Date.UTC(y, mo - 1, d, h, mi, s);
  return Number.isFinite(time) ? time : null;
}

/** A page (200, or '-' for a capture the archive did not grade), a move (3xx) or an error (4xx, 5xx). */
export function captureKind(status: string): HistoryKind {
  if (/^3\d\d$/.test(status)) return 'moved';
  if (/^[45]\d\d$/.test(status)) return 'error';
  return 'page';
}

export function historyPoints(captures: readonly HistoryCapture[]): HistoryPoint[] {
  const points: HistoryPoint[] = [];
  for (const item of captures) {
    const time = captureTime(item.timestamp);
    if (time !== null) points.push({ timestamp: item.timestamp, time, length: Math.max(0, Number(item.length) || 0), kind: captureKind(item.status) });
  }
  return points.sort((a, b) => a.time - b.time);
}

/** The `days`-long stretch holding the most versions (the earliest such stretch when two hold as many). */
export function busiestWindow(points: readonly HistoryPoint[], days = 30): HistoryWindow | null {
  if (!points.length) return null;
  const span = days * DAY;
  let best: HistoryWindow = { from: points[0].time, to: points[0].time + span, count: 0 };
  for (let start = 0, end = 0; start < points.length; start++) {
    while (end < points.length && points[end].time < points[start].time + span) end++;
    if (end - start > best.count) best = { from: points[start].time, to: points[start].time + span, count: end - start };
  }
  return best;
}

/** The largest change in stored size between two pages next to each other in time (shrinking or growing). Pages of
 * under 1 KB on either side are left out: the archive stores some empty answers that small. */
export function largestChange(points: readonly HistoryPoint[], least = 1024): HistoryChange | null {
  const pages = points.filter(point => point.kind === 'page' && point.length >= least);
  let best: HistoryChange | null = null, bestScore = 0;
  for (let index = 1; index < pages.length; index++) {
    const ratio = pages[index].length / pages[index - 1].length, score = Math.abs(Math.log(ratio));
    if (score > bestScore) { bestScore = score; best = { from: pages[index - 1], to: pages[index], ratio }; }
  }
  return best && bestScore >= Math.log(1.5) ? best : null;
}

/** Time shown for a range: the whole list, its last 365 days, or its busiest 30 days (each with a little room). */
export function rangeSpan(points: readonly HistoryPoint[], range: HistoryRange, busiest = busiestWindow(points)): { from: number; to: number } {
  if (!points.length) return { from: 0, to: DAY };
  const first = points[0].time, last = points[points.length - 1].time;
  let from = first, to = last;
  if (range === 'year') from = Math.max(first, last - 365 * DAY);
  if (range === 'busiest' && busiest) { from = busiest.from; to = Math.min(busiest.to, last); }
  const room = Math.max((to - from) * 0.03, DAY / 2);
  return { from: from - room, to: to + room };
}


/**
 * The levels of axis marks, coarse to fine: each level's usual gap in days, and the gap on the drawing (in drawing
 * units) at which it starts to show and at which it shows fully. A zoom spreads the marks apart, so each level fades in
 * as its gap grows and out as it shrinks; no set of labels is swapped for another in one frame (owner, 13 Dec 2026:
 * nothing may move suddenly). The middle of each fade is the old switch point for a 828-unit drawing: quarters under
 * about 3 years, months under 18 months, weeks under 62 days, every other day under 21 days, every day under a week.
 * In a narrow drawing the years themselves thin out the same way: 2017 goes before 2018, and 2018 before 2020.
 */
const LEVELS = [
  { days: 365.25, from: 0, full: 0 },     // 1 Jan, named by its year: shown while the years have room (yearRoom)
  { days: 91.31, from: 62, full: 76 },    // 1 Apr, 1 Jul, 1 Oct
  { days: 30.44, from: 40, full: 50 },    // the first of the other months
  { days: 7, from: 86, full: 100 },       // the 8th, 15th and 22nd
  { days: 2, from: 76, full: 92 },        // the other odd days
  { days: 1, from: 100, full: 120 },      // every day
] as const;

/** Axis marks for the span `from`..`to` drawn `width` units wide (the chart's plot is 828), each with its presence. */
export function rangeTicks(from: number, to: number, width = 828): HistoryTick[] {
  const spanDays = Math.max((to - from) / DAY, 1e-6);
  const presence = LEVELS.map(level => level.full === 0 ? 1
    : Math.max(0, Math.min(1, (width * level.days / spanDays - level.from) / (level.full - level.from))));
  const ticks: HistoryTick[] = [];
  const yearRoom = (year: number) => { let step = 1; while (step < 64 && year % (step * 2) === 0) step *= 2; return Math.max(0, Math.min(1, (width * 365.25 * step / spanDays - 28) / 8)); };
  const add = (time: number, label: string, major: boolean, shown: number) => {
    if (shown > 0.001 && time > from && time <= to) ticks.push({ time, label, major, presence: Math.min(1, shown) });
  };
  const start = new Date(from);
  // While the day marks come in, the first of a month changes from "Dec" to "1 Dec" by a crossfade.
  const dayNames = presence[3];
  for (let at = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1); at <= to;) {
    const date = new Date(at), month = date.getUTCMonth();
    if (month === 0) add(at, String(date.getUTCFullYear()), true, yearRoom(date.getUTCFullYear()));
    else {
      const shown = presence[month % 3 === 0 ? 1 : 2];
      add(at, MONTHS[month], false, shown * (1 - dayNames));
      add(at, `1 ${MONTHS[month]}`, true, shown * dayNames);
    }
    at = Date.UTC(date.getUTCFullYear(), month + 1, 1);
  }
  if (presence[3] > 0 || presence[4] > 0 || presence[5] > 0) {
    for (let at = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()); at <= to; at += DAY) {
      const date = new Date(at), dayOfMonth = date.getUTCDate();
      if (dayOfMonth === 1) continue;
      let level = dayOfMonth === 8 || dayOfMonth === 15 || dayOfMonth === 22 ? 3 : dayOfMonth % 2 ? 4 : 5;
      // An odd day one day before the next month's first would crowd it: it shows only with every day.
      if (level === 4 && Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) - at < 1.5 * DAY) level = 5;
      add(at, `${dayOfMonth} ${MONTHS[date.getUTCMonth()]}`, false, presence[level]);
    }
  }
  return ticks.sort((a, b) => a.time - b.time);
}

/** Stored size as people read it: 820 B, 4.6 KB, 1.2 MB (1 KB = 1,024 bytes, as the archive's own pages count). */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Index of the point nearest `time` (points sorted by time). */
export function nearestPoint(points: readonly HistoryPoint[], time: number): number {
  let low = 0, high = points.length - 1;
  if (high < 0) return -1;
  while (high - low > 1) { const middle = (low + high) >> 1; if (points[middle].time < time) low = middle; else high = middle; }
  return Math.abs(points[low].time - time) <= Math.abs(points[high].time - time) ? low : high;
}
