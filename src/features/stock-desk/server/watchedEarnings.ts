/** Next earnings dates for the operator's watched companies (F-331). The market calendar lists the next seven days
 * for all companies; a watchlist needs each company's own next date, however far out. The date comes from the
 * provider's company calendar and stays a provider estimate: a date range or an estimate flag is shown as estimated,
 * a date already past is "no date", and a failed read is "unavailable", never a guess. Reads are bounded (24
 * symbols, two at a time) and kept for six hours per symbol, so reopening the view does not read again. */
import { providerDisplayName } from '../shared/providerName';

export type WatchedEarningsRow = {
  symbol: string; name: string; isoDate: string; endIsoDate?: string; estimated: boolean;
  epsForecast?: number; epsCurrency?: string; source: string; retrievedAt: string;
};
export type WatchedEarnings = { rows: WatchedEarningsRow[]; noDate: string[]; unavailable: string[] };
export type EarningsSummaryRead = (symbol: string, signal: AbortSignal) => Promise<unknown>;

export const WATCHED_EARNINGS_LIMIT = 24;
const SYMBOL = /^[A-Z0-9.\-^=]{1,24}$/;
const SOURCE = 'Yahoo Finance company calendar';

/** The symbols of a request: upper case, valid, once each, at most 24. */
export function watchedSymbols(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  return [...new Set(raw.split(',').map(value => value.trim().toUpperCase()).filter(value => SYMBOL.test(value)))].slice(0, WATCHED_EARNINGS_LIMIT);
}

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const isoDay = (value: unknown) => {
  const date = value instanceof Date ? value : typeof value === 'string' || typeof value === 'number' ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null;
};
const numeric = (value: unknown) => {
  const raw = typeof value === 'number' ? value : typeof record(value).raw === 'number' ? record(value).raw as number : NaN;
  return Number.isFinite(raw) ? raw : undefined;
};

/** One company's next earnings date from a provider summary, or null when it states no date from today on. */
export function earningsRow(symbol: string, summary: unknown, now: Date): WatchedEarningsRow | null {
  const earnings = record(record(record(summary).calendarEvents).earnings), price = record(record(summary).price);
  if(price.symbol!=null&&String(price.symbol).toUpperCase()!==symbol)return null;
  const days = (Array.isArray(earnings.earningsDate) ? earnings.earningsDate : []).map(isoDay).filter((day): day is string => Boolean(day)).sort();
  const today = now.toISOString().slice(0, 10);
  if (!days.length || days.at(-1)! < today) return null;
  const first = days[0], last = days.at(-1)!;
  const name = providerDisplayName(price.shortName, price.longName, symbol);
  const eps = numeric(earnings.earningsAverage);
  return {
    symbol, name, isoDate: first,
    ...(last !== first ? { endIsoDate: last } : {}),
    estimated: last !== first || earnings.isEarningsDateEstimate === true,
    ...(eps === undefined ? {} : { epsForecast: eps }),
    ...(typeof earnings.currency==='string'&&/^[A-Z]{3}$/.test(earnings.currency)?{epsCurrency:earnings.currency}:{}),
    source: SOURCE, retrievedAt: now.toISOString(),
  };
}

type Kept = { at: number; row: WatchedEarningsRow | null };

export class WatchedEarningsReader {
  private kept = new Map<string, Kept>();
  constructor(private readSummary: EarningsSummaryRead, private options: { ttlMs?: number; maxKept?: number; now?: () => Date } = {}) {}

  /** fresh reads every symbol again (the operator's Refresh); other reads reuse dates kept within six hours. */
  async read(symbols: string[], signal: AbortSignal, fresh = false): Promise<WatchedEarnings> {
    const now = this.options.now?.() || new Date(), ttl = this.options.ttlMs ?? 6 * 3600_000;
    const result = new Map<string, WatchedEarningsRow | null | 'unavailable'>();
    const due = symbols.filter(symbol => {
      const kept = this.kept.get(symbol);
      if (kept && !fresh && now.getTime() - kept.at < ttl) { result.set(symbol, kept.row); return false; }
      return true;
    });
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(2, due.length) }, async () => {
      while (next < due.length) {
        const symbol = due[next++];
        signal.throwIfAborted();
        try {
          const row = earningsRow(symbol, await this.readSummary(symbol, signal), now);
          this.keep(symbol, { at: now.getTime(), row });
          result.set(symbol, row);
        } catch (error) {
          if (signal.aborted) throw error;
          result.set(symbol, 'unavailable');
        }
      }
    }));
    signal.throwIfAborted();
    if (due.length && due.every(symbol => result.get(symbol) === 'unavailable') && result.size === due.length) throw Error('The earnings provider is unavailable.');
    const rows: WatchedEarningsRow[] = [], noDate: string[] = [], unavailable: string[] = [];
    for (const symbol of symbols) {
      const value = result.get(symbol);
      if (value === 'unavailable') unavailable.push(symbol); else if (value) rows.push(value); else noDate.push(symbol);
    }
    rows.sort((left, right) => left.isoDate.localeCompare(right.isoDate) || left.symbol.localeCompare(right.symbol));
    return { rows, noDate, unavailable };
  }

  private keep(symbol: string, kept: Kept) {
    this.kept.delete(symbol);
    this.kept.set(symbol, kept);
    while (this.kept.size > (this.options.maxKept ?? 200)) this.kept.delete(this.kept.keys().next().value!);
  }
}
