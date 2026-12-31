import { easternWallClockToUtc } from '../quotes/realtimeSources';

/** Economic calendar (adaptation plan §4 #14, 24 Nov 2026): the BLS release schedule, and for headline releases the numbers
 * as published that day with the prior month's revision, from ALFRED vintages (the St. Louis Fed's archive of each value
 * as it was known on a date). Actual and prior only: consensus forecasts are paid data and are not shown. Free sources,
 * no key; public domain (US government statistics). */
export type FigureDisplay = 'change' | 'level' | 'pctChange';
type SeriesSpec = { id: string; label: string; unit: string; display: FigureDisplay };
/** Headline BLS releases and the FRED series that carry their main figure. Other releases are listed without numbers. */
export const RELEASE_SERIES: Record<string, SeriesSpec[]> = {
  'Employment Situation': [
    { id: 'PAYEMS', label: 'Nonfarm payrolls', unit: 'thousand jobs', display: 'change' },
    { id: 'UNRATE', label: 'Unemployment rate', unit: 'percent', display: 'level' },
  ],
  'Consumer Price Index': [{ id: 'CPIAUCSL', label: 'CPI, all items', unit: 'percent, month over month', display: 'pctChange' }],
  'Producer Price Index': [{ id: 'PPIFIS', label: 'PPI, final demand', unit: 'percent, month over month', display: 'pctChange' }],
  'Job Openings and Labor Turnover Survey': [{ id: 'JTSJOL', label: 'Job openings', unit: 'thousand', display: 'level' }],
};
export const HEADLINE_RELEASES = ['Employment Situation', 'Consumer Price Index', 'Producer Price Index', 'Job Openings and Labor Turnover Survey', 'Real Earnings',
  'U.S. Import and Export Price Indexes', 'Productivity and Costs', 'Employment Cost Index'];

export type ScheduledRelease = { name: string; at: string; day: string };
export type Observation = { date: string; value: number };
export type ReleaseFigure = { series: string; label: string; unit: string; display: FigureDisplay; period: string; actual: number; prior: number; priorFirst?: number };
export type EconomicRelease = ScheduledRelease & { status: 'released' | 'upcoming'; figures: ReleaseFigure[]; note?: string };

/** The BLS iCalendar feed → headline releases in a window, in time order. Times are New York wall clock in the feed. */
export function parseBlsCalendar(ics: string, now: number, pastDays = 14, futureDays = 35): ScheduledRelease[] {
  const from = now - pastDays * 86_400_000, to = now + futureDays * 86_400_000;
  return ics.replace(/\r\n[ \t]/g, '').split('BEGIN:VEVENT').slice(1).flatMap((block) => {
    const name = /\nSUMMARY:([^\r\n]+)/.exec(block)?.[1]?.trim().replace(/\\,/g, ',') || '';
    const start = /\nDTSTART;TZID=US-Eastern:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/.exec(block);
    if (!name || !start || !HEADLINE_RELEASES.includes(name)) return [];
    const [, y, mo, d, h, mi] = start.map(Number) as unknown as number[];
    const at = easternWallClockToUtc(Date.UTC(y, mo - 1, d, h, mi));
    return at >= from && at <= to ? [{ name, at: new Date(at).toISOString(), day: `${start[1]}-${start[2]}-${start[3]}` }] : [];
  }).sort((a, b) => a.at.localeCompare(b.at));
}

const round = (value: number, digits: number) => Number(value.toFixed(digits));
/** One series' figure from two vintages: `after` as known on the release day, `before` as known the day before. The
 * newest observation in `after` is what the release published; the one before it is the prior month as revised that day,
 * and `before`'s value for that month is how it had been published until then. Null when the release is not in the
 * archive yet (the newest observation is the same in both vintages). */
export function releaseFigure(spec: SeriesSpec, after: Observation[], before: Observation[]): ReleaseFigure | null {
  const n = after.length;
  if (n < 3 || !before.length || after[n - 1].date === before[before.length - 1].date) return null;
  const at = (rows: Observation[], date: string) => rows.find((row) => row.date === date)?.value;
  const [p2, p1, p0] = [after[n - 3], after[n - 2], after[n - 1]];
  const b1 = at(before, p1.date), b2 = at(before, p2.date);
  const figure = (latest: number, previous: number) => spec.display === 'change' ? round(latest - previous, 1) : round((latest / previous - 1) * 100, 2);
  const base = { series: spec.id, label: spec.label, unit: spec.unit, display: spec.display, period: p0.date };
  if (spec.display === 'level') return { ...base, actual: p0.value, prior: p1.value, ...(b1 !== undefined && b1 !== p1.value ? { priorFirst: b1 } : {}) };
  const priorFirst = b1 !== undefined && b2 !== undefined ? figure(b1, b2) : undefined;
  const prior = figure(p1.value, p2.value);
  return { ...base, actual: figure(p0.value, p1.value), prior, ...(priorFirst !== undefined && priorFirst !== prior ? { priorFirst } : {}) };
}

/** The day before an ISO date. */
export const dayBefore = (day: string) => new Date(Date.parse(`${day}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** An ALFRED vintage CSV ("observation_date,PAYEMS_20261003") → observations, oldest first. */
export function parseVintageCsv(text: string): Observation[] {
  return text.trim().split(/\r?\n/).slice(1).flatMap((line) => {
    const [date, raw] = line.split(',');
    const value = Number(raw);
    return /^\d{4}-\d{2}-\d{2}$/.test(date || '') && raw?.trim() && raw !== '.' && Number.isFinite(value) ? [{ date, value }] : [];
  });
}

export type EconomicCalendar = { releases: EconomicRelease[]; source: string; licence: 'public-domain'; note: string; retrievedAt: string };
type FetchText = (url: string, accept: string, maxBytes: number, signal?: AbortSignal) => Promise<string>;
/** At most six released headline releases get figures per read; each needs two vintages per series. */
const MAX_RELEASES_WITH_FIGURES = 6;
export async function readEconomicCalendar(fetchText: FetchText, signal?: AbortSignal, now = Date.now()): Promise<EconomicCalendar> {
  const releases = parseBlsCalendar(await fetchText('https://www.bls.gov/schedule/news_release/bls.ics', 'text/calendar', 1_500_000, signal), now);
  const since = new Date(now - 3 * 365 * 86_400_000).toISOString().slice(0, 10);
  const vintages = new Map<string, Promise<Observation[]>>();
  const vintage = (id: string, day: string) => {
    const key = `${id}@${day}`;
    if (!vintages.has(key)) vintages.set(key, fetchText(`https://alfred.stlouisfed.org/graph/alfredgraph.csv?id=${id}&cosd=${since}&vintage_date=${day}`, 'text/csv', 300_000, signal).then(parseVintageCsv));
    return vintages.get(key)!;
  };
  const withFigures = new Set(releases.filter((release) => Date.parse(release.at) <= now && RELEASE_SERIES[release.name]).slice(-MAX_RELEASES_WITH_FIGURES));
  const out: EconomicRelease[] = [];
  for (const release of releases) {
    const released = Date.parse(release.at) <= now, figures: ReleaseFigure[] = [];
    let failed = false;
    if (withFigures.has(release)) for (const spec of RELEASE_SERIES[release.name]) {
      try { const figure = releaseFigure(spec, await vintage(spec.id, release.day), await vintage(spec.id, dayBefore(release.day))); if (figure) figures.push(figure); }
      catch { failed = true; }
    }
    const note = !withFigures.has(release) ? undefined : failed ? 'The archive did not answer for this release.' : figures.length ? undefined : 'Not in the ALFRED archive yet; it usually appears within a day.';
    out.push({ ...release, status: released ? 'released' : 'upcoming', figures, ...(note ? { note } : {}) });
  }
  return { releases: out, source: 'BLS release schedule; figures from ALFRED (Federal Reserve Bank of St. Louis)', licence: 'public-domain',
    note: 'Actual and prior as published that day, and the prior month as first published. Consensus forecasts are paid data and are not shown.', retrievedAt: new Date(now).toISOString() };
}
