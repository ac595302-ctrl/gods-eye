import { forecastDisplay, mergeEarnings, type ForecastRow } from '../../stock-desk/shared/earningsForecast';
/** The days ahead for the overview (22 Dec 2026): dated records only, from the features that own them. Nothing is
 * estimated here: an earnings date that its provider calls an estimate says so, and a record without a date is left out. */
export interface PlanItem { key: string; at: number; /** A time of day, or the part of the day the provider states. */ time: string; title: string; detail: string; open: { app: string; title: string; data: unknown } }
export interface PlanDay { day: string; label: string; items: PlanItem[] }
export interface PlanSources {
  watched?: { rows?: Array<ForecastRow & { name: string; isoDate: string; estimated: boolean; retrievedAt?: string }> };
  earnings?: Array<ForecastRow & { name?: string; time?: string; marketCap?: string; retrievedAt?: string }>;
  economy?: { releases?: Array<{ name: string; at: string; status: string; figures?: Array<{ label: string; display?: string; unit?: string; actual: number; prior: number }> }> };
  flows?: { flows?: Array<{ id: string; name: string; on?: boolean; nextRunAt: number | null }> };
  predictions?: { predictions?: Array<{ predictionId: string; question: string; horizon?: string; status: string; resolved?: unknown; supersededBy?: string | null; answers?: Array<{ label: string; value: number }> }> };
}
const DAYS = 7, PER_DAY = 6;
const dayOf = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dollars = (value: string | undefined) => Number(String(value || '').replace(/[^0-9.]/g, '')) || 0;
const market = (symbol: string, name: string) => ({ app: 'alco', title: 'Stock Desk', data: { investigationContext: { kind: 'market', title: name || symbol, symbol } } });

/** "After close, forecast $1.48 a share": one sentence, whichever parts it has. */
export const planWords = (item: Pick<PlanItem, 'time' | 'detail'>) => item.time && item.detail ? `${item.time}, ${/^(US|Yes|No)\b/.test(item.detail) ? item.detail : item.detail[0].toLowerCase() + item.detail.slice(1)}` : item.time || item.detail;

export function planDays(sources: PlanSources, now = Date.now()): PlanDay[] {
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  const days = Array.from({ length: DAYS }, (_item, index) => { const date = new Date(start); date.setDate(start.getDate() + index); return { date, day: dayOf(date), items: [] as PlanItem[] }; });
  const put = (day: string, item: PlanItem) => days.find(entry => entry.day === day)?.items.push(item);
  // A report day has no hour: "before open" and "after close" are the provider's own words, sorted around the New York day.
  const report = (symbol: string, name: string, day: string, time: string, detail: string) => put(day, { key: `earnings:${symbol}`, at: Date.parse(`${day}T${/pre|before/i.test(time) ? '08:00' : /after/i.test(time) ? '16:30' : '12:00'}:00`),
    time: /pre|before/i.test(time) ? 'Before open' : /after/i.test(time) ? 'After close' : '', title: `${name || symbol} reports earnings`, detail, open: market(symbol, name) });
  const checked = (at?: string) => at && Number.isFinite(Date.parse(at)) ? 'checked ' + new Date(at).toLocaleDateString() : '';
  const forecast = (row: ForecastRow) => {
    const value = forecastDisplay(row);
    return value === 'Not supplied' ? '' : 'EPS forecast ' + value;
  };
  const watched = new Set<string>();
  for (const row of sources.watched?.rows || []) {
    const listed = (sources.earnings || []).find(item => item.symbol === row.symbol && item.isoDate === row.isoDate);
    watched.add(row.symbol);
    const basis = listed ? mergeEarnings([row, listed])[0] : row;
    if (!basis) continue;
    const date = row.endIsoDate ? 'estimated range through ' + row.endIsoDate : row.estimated ? 'date is an estimate' : '';
    report(row.symbol, row.name, row.isoDate, listed?.time || '', [forecast(basis), date, 'on your watchlist', checked(row.retrievedAt)].filter(Boolean).join(', '));
  }
  // Beside the watched ones, the three largest companies of each day: a day can list a hundred.
  for (const entry of days) for (const row of (sources.earnings || []).filter(item => item.isoDate === entry.day && item.symbol && !watched.has(item.symbol)).sort((a, b) => dollars(b.marketCap) - dollars(a.marketCap)).slice(0, 3))
    report(row.symbol, row.name || row.symbol, entry.day, row.time || '', [forecast(row), row.estimated ? 'date is an estimate' : '', checked(row.retrievedAt)].filter(Boolean).join(', '));
  for (const release of sources.economy?.releases || []) {
    const at = Date.parse(release.at);
    if (!Number.isFinite(at)) continue;
    const figure = release.figures?.[0];
    put(dayOf(new Date(at)), { key: `release:${release.name}:${release.at}`, at, time: clock(at), title: release.name, detail: release.status === 'released' && figure ? `${figure.label} published` : 'US official release',
      open: { app: 'global-feed', title: 'Global Feed', data: { initialView: 'stock-desk', initialTopic: 'FINANCE' } } });
  }
  for (const flow of sources.flows?.flows || []) if (flow.nextRunAt && flow.nextRunAt >= now) put(dayOf(new Date(flow.nextRunAt)), { key: `flow:${flow.id}`, at: flow.nextRunAt, time: clock(flow.nextRunAt), title: flow.name, detail: 'Automation runs', open: { app: 'tools', title: 'Tactical Tools', data: { toolsView: 'automation' } } });
  for (const item of sources.predictions?.predictions || []) {
    const at = Date.parse(item.horizon || '');
    if (!Number.isFinite(at) || item.resolved || item.supersededBy || !item.answers?.length) continue;
    const best = [...item.answers].sort((a, b) => b.value - a.value)[0];
    put(dayOf(new Date(at)), { key: `prediction:${item.predictionId}`, at, time: '', title: item.question, detail: `Your prediction settles: ${best.label}, ${Math.round(best.value * 100)}%`, open: { app: 'predictions', title: 'Predictions', data: { predictionId: item.predictionId } } });
  }
  return days.filter(entry => entry.items.length).map((entry, index, all) => ({
    day: entry.day,
    label: entry.day === days[0].day ? 'Today' : entry.day === days[1].day ? 'Tomorrow' : entry.date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }),
    items: entry.items.sort((a, b) => a.at - b.at || a.title.localeCompare(b.title)).slice(0, all.length > 1 && index ? 3 : PER_DAY),
  }));
}
