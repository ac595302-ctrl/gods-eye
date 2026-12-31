import { sessionDay, simpleAverage } from '../../shared/chartIndicators';
import type { TimelineMarker } from './api';
import type { DailyClose } from './dailyCloses';

/** "Why it moved": what was reported on the days of the largest moves, and what the closes themselves show. Reports come
 * from Memory with their publishers; the figures are calculated here. A report on the same day is shown beside the move,
 * never as its proven cause, and nothing here asks a model. */
export interface DayReport {
  date: string;
  kind: TimelineMarker['kind'];
  title: string;
  /** The move of that session against the close before it; null when the market was shut or the close is not known. */
  move: number | null;
  publishers: string[];
  items: Array<Pick<TimelineMarker, 'label' | 'detail' | 'objectId' | 'url' | 'kind' | 'memory'>>;
}
/** What the timeline writes when an article has no publisher name. */
const UNNAMED = new Set(['linked in Memory', 'named in text']);
const WEIGHT: Record<TimelineMarker['kind'], number> = { earnings: 3, event: 2, report: 1, news: 0 };

/** Up to `limit` days that have reports: the newest one, then the days with the largest moves. Newest first. */
export function reportedDays(markers: readonly TimelineMarker[], closes: readonly DailyClose[], limit = 3): DayReport[] {
  const moves = new Map<string, number>();
  closes.forEach((row, index) => { const before = closes[index - 1]?.close; if (before > 0) moves.set(sessionDay(row.time), (row.close / before - 1) * 100); });
  const days = new Map<string, TimelineMarker[]>();
  for (const marker of markers) if (/^\d{4}-\d{2}-\d{2}$/.test(marker.date) && marker.label.trim()) days.set(marker.date, [...(days.get(marker.date) || []), marker]);
  const reports = [...days].map(([date, items]): DayReport => {
    const ordered = [...items].sort((a, b) => WEIGHT[b.kind] - WEIGHT[a.kind]), lead = ordered[0];
    return { date, kind: lead.kind, title: lead.label.trim(), move: moves.get(date) ?? null, publishers: [...new Set(items.filter((item) => item.kind === 'news').map((item) => (item.detail || '').split(' · ')[0].trim()).filter((name) => name && !UNNAMED.has(name)))],
      items: ordered.map(({ label, detail, objectId, url, kind, memory }) => ({ label, detail, objectId, url, kind, ...(memory ? { memory } : {}) })) };
  }).sort((a, b) => b.date.localeCompare(a.date));
  const [newest, ...older] = reports;
  return newest ? [newest, ...older.sort((a, b) => Math.abs(b.move ?? 0) - Math.abs(a.move ?? 0)).slice(0, limit - 1)].sort((a, b) => b.date.localeCompare(a.date)) : [];
}

const percent = (value: number) => `${Math.abs(value).toFixed(1)}%`;
/** What the completed closes say now: the place against the 50-day average, the size of the last move, and the distance
 * from the year's highest close. A fact without enough history is left out. */
export function measuredFacts(symbol: string, closes: readonly DailyClose[]): Array<{ id: string; text: string; note: string }> {
  const values = closes.map((row) => row.close), last = values[values.length - 1], facts: Array<{ id: string; text: string; note: string }> = [];
  if (!(last > 0)) return facts;
  const average = simpleAverage(values, 50)[values.length - 1];
  if (average) { const gap = (last / average - 1) * 100; facts.push({ id: 'average', text: Math.abs(gap) < 0.05 ? `${symbol} is at its 50-day average.` : `${symbol} is ${percent(gap)} ${gap > 0 ? 'above' : 'below'} its 50-day average.`, note: 'Measured from the closes' }); }
  const moves = values.map((value, index) => index && values[index - 1] > 0 ? (value / values[index - 1] - 1) * 100 : null), move = moves[moves.length - 1];
  if (move !== null && move !== undefined && Math.abs(move) >= 0.05) {
    let since = moves.length - 2; while (since >= 1 && Math.abs(moves[since] ?? 0) < Math.abs(move)) since -= 1;
    const sessions = moves.length - 1 - Math.max(since, 0);
    // "The largest move in N sessions" is worth a line only from a month up.
    if (sessions >= 20) facts.push({ id: 'move', text: `The last session's ${move > 0 ? 'rise' : 'fall'} of ${percent(move)} is the largest move in ${since >= 1 ? `${sessions} sessions` : `the ${sessions} sessions kept here`}.`, note: 'Measured from the closes' });
  }
  if (closes[0].time <= closes[closes.length - 1].time - 358 * 86_400) {
    const from = closes[closes.length - 1].time - 365 * 86_400, high = Math.max(...closes.filter((row) => row.time >= from).map((row) => row.close)), gap = (last / high - 1) * 100;
    facts.push({ id: 'high', text: gap > -0.05 ? `${symbol} closed at its highest close of the year.` : `${symbol} is ${percent(gap)} below its highest close of the year.`, note: 'Measured from the closes' });
  }
  return facts;
}
