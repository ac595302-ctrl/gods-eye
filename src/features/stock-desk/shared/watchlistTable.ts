import { csvField } from './provenanceCsv';

/** The numbers, the order and the CSV file of a watchlist. Two sources stand side by side and never mix: the latest
 * trade (price, today, volume, the day's range) and the daily closes of the last year (the line and every longer
 * change). A number that its source did not give is absent, sorts last and is written as an empty cell. */
export type WatchNumber = 'price' | 'today' | 'volume' | 'open' | 'prevClose' | 'dayLow' | 'dayHigh' | 'days5' | 'days21' | 'days63' | 'days126' | 'ytd' | 'days252' | 'belowHigh' | 'aboveLow';
export type WatchColumn = 'line' | 'volume' | 'dayRange' | 'open' | 'prevClose' | 'days5' | 'days21' | 'days63' | 'days126' | 'ytd' | 'days252' | 'belowHigh' | 'aboveLow';
export type WatchSort = 'added' | 'symbol' | 'name' | WatchNumber;
export const WATCH_COLUMNS: Record<WatchColumn, { label: string; head: string; help?: string }> = {
  line: { label: 'Six-month line', head: '', help: 'The daily closes of the last 126 trading days' },
  volume: { label: 'Volume', head: 'Volume', help: 'Shares traded in the latest session' }, dayRange: { label: 'Range of the day', head: 'Day' }, open: { label: 'Open', head: 'Open' }, prevClose: { label: 'Previous close', head: 'Prev. close' },
  days5: { label: 'One week', head: '1 week', help: '5 trading days, from daily closes' }, days21: { label: 'One month', head: '1 month', help: '21 trading days, from daily closes' }, days63: { label: 'Three months', head: '3 months', help: '63 trading days, from daily closes' },
  days126: { label: 'Six months', head: '6 months', help: '126 trading days, from daily closes' }, ytd: { label: 'This year', head: 'This year', help: 'Since the last close of the year before, from daily closes' }, days252: { label: 'One year', head: '1 year', help: '252 trading days, from daily closes' },
  belowHigh: { label: 'Below the one-year high', head: 'Below high', help: 'How far the last close is under the highest close of the last 252 trading days' }, aboveLow: { label: 'Above the one-year low', head: 'Above low', help: 'How far the last close is over the lowest close of the last 252 trading days' },
};
export const WATCH_COLUMN_IDS = Object.keys(WATCH_COLUMNS) as WatchColumn[];
export const WATCH_SORTS: Record<WatchSort, string> = { added: 'As you added them', symbol: 'Ticker', name: 'Name', price: 'Price', today: 'Today', volume: 'Volume', open: 'Open', prevClose: 'Previous close', dayLow: 'Low of the day', dayHigh: 'High of the day',
  days5: 'One week', days21: 'One month', days63: 'Three months', days126: 'Six months', ytd: 'This year', days252: 'One year', belowHigh: 'Below the one-year high', aboveLow: 'Above the one-year low' };

/** How one list is shown. `list` is the group's name; the General list is "". */
export interface WatchLayout { list: string; columns: WatchColumn[]; sortBy: WatchSort; sortDir: 'asc' | 'desc' }
export const startLayout = (list: string): WatchLayout => ({ list, columns: ['line'], sortBy: 'added', sortDir: 'asc' });
/** Layouts that came from storage or Memory; a broken one is refused, never repaired into another. */
export function validWatchLayouts(value: unknown): WatchLayout[] | null {
  if (!Array.isArray(value) || value.length > 25) return null;
  const lists = new Set<string>();
  for (const item of value) {
    const row = item as WatchLayout;
    if (!row || typeof row !== 'object' || typeof row.list !== 'string' || row.list.length > 40 || lists.has(row.list) || !Array.isArray(row.columns) || row.columns.length > WATCH_COLUMN_IDS.length || !row.columns.every((id) => Object.hasOwn(WATCH_COLUMNS, id)) || new Set(row.columns).size !== row.columns.length
      || !Object.hasOwn(WATCH_SORTS, row.sortBy) || (row.sortDir !== 'asc' && row.sortDir !== 'desc')) return null;
    lists.add(row.list);
  }
  return value as WatchLayout[];
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
/** Changes over a number of trading days, from daily closes alone. A history that is too short gives no number. */
export function closeNumbers(closes: Array<{ time: number; close: number }>): Partial<Record<WatchNumber, number>> {
  const rows = closes.filter((row) => row.close > 0), last = rows.at(-1); if (!last) return {};
  const back = (days: number) => rows.length > days ? (last.close / rows[rows.length - 1 - days].close - 1) * 100 : undefined, year = new Date(last.time * 1000).getUTCFullYear();
  const before = rows.filter((row) => new Date(row.time * 1000).getUTCFullYear() < year).at(-1), span = rows.slice(-252), enough = span.length === 252;
  const values = { days5: back(5), days21: back(21), days63: back(63), days126: back(126), days252: back(252), ytd: before && (last.close / before.close - 1) * 100,
    belowHigh: enough ? (1 - last.close / Math.max(...span.map((row) => row.close))) * 100 : undefined, aboveLow: enough ? (last.close / Math.min(...span.map((row) => row.close)) - 1) * 100 : undefined };
  return Object.fromEntries(Object.entries(values).filter(([, value]) => finite(value)));
}
export interface WatchQuote { name?: string; c?: number; dp?: number; v?: number; o?: number; pc?: number; h?: number; l?: number }
export interface WatchRow { symbol: string; name: string; numbers: Partial<Record<WatchNumber, number>> }
export function watchRow(symbol: string, quote: WatchQuote | undefined, closes: Array<{ time: number; close: number }> = []): WatchRow {
  const live = quote ? { price: quote.c, today: quote.dp, volume: quote.v, open: quote.o, prevClose: quote.pc, dayLow: quote.l, dayHigh: quote.h } : {};
  return { symbol, name: quote?.name || '', numbers: { ...closeNumbers(closes), ...Object.fromEntries(Object.entries(live).filter(([, value]) => finite(value))) } };
}
/** The order on view. Rows without the number stand last in both directions, in the order in which they were added. */
export function sortWatch(rows: WatchRow[], sortBy: WatchSort, sortDir: 'asc' | 'desc'): WatchRow[] {
  const way = sortDir === 'asc' ? 1 : -1, at = new Map(rows.map((row, index) => [row.symbol, index]));
  if (sortBy === 'added') return way === 1 ? [...rows] : [...rows].reverse();
  return [...rows].sort((left, right) => {
    if (sortBy === 'symbol') return way * left.symbol.localeCompare(right.symbol);
    if (sortBy === 'name') return left.name && right.name ? way * left.name.localeCompare(right.name) || at.get(left.symbol)! - at.get(right.symbol)! : Number(!left.name) - Number(!right.name) || at.get(left.symbol)! - at.get(right.symbol)!;
    const a = left.numbers[sortBy], b = right.numbers[sortBy];
    return a === undefined || b === undefined ? Number(a === undefined) - Number(b === undefined) || at.get(left.symbol)! - at.get(right.symbol)! : way * (a - b) || at.get(left.symbol)! - at.get(right.symbol)!;
  });
}

const CSV: Array<[string, WatchNumber]> = [['price_usd', 'price'], ['today_percent', 'today'], ['volume', 'volume'], ['open_usd', 'open'], ['previous_close_usd', 'prevClose'], ['day_low_usd', 'dayLow'], ['day_high_usd', 'dayHigh'], ['week_percent', 'days5'], ['month_percent', 'days21'], ['three_months_percent', 'days63'],
  ['six_months_percent', 'days126'], ['this_year_percent', 'ytd'], ['one_year_percent', 'days252'], ['below_one_year_high_percent', 'belowHigh'], ['above_one_year_low_percent', 'aboveLow']];
/** The whole list with every number the desk has for it. A coin trades in US dollars here as well (BTC-USD). */
export function watchCsv(list: string, rows: WatchRow[], read: {
  quoteFor(symbol: string): { source: string; quality: string; knownTime?: string; eventTime?: string } | null;
  closes: string; exportedAt: string;
}): string {
  return [['list', 'symbol', 'name', ...CSV.map(([name]) => name), 'price_source', 'history_source', 'licence', 'read_at', 'price_status', 'market_time', 'exported_at'].join(','),
    ...rows.map((row) => {
      const quote = row.numbers.price === undefined ? null : read.quoteFor(row.symbol);
      return [list, row.symbol, row.name, ...CSV.map(([, id]) => row.numbers[id] === undefined ? undefined : Number(row.numbers[id]!.toPrecision(10))),
        quote?.source, row.numbers.days5 === undefined ? '' : read.closes, 'Personal use only; not for redistribution',
        quote?.knownTime, quote?.quality || 'unavailable', quote?.eventTime, read.exportedAt].map(csvField).join(',');
    })].join('\r\n') + '\r\n';
}
const SYMBOL = /^[A-Z0-9.\-^=]{1,24}$/;
/** Symbols from a CSV file: its Symbol or Ticker column, or a plain list. What cannot be a symbol is named, not guessed. */
export function readWatchCsv(text: string): { symbols: string[]; unread: string[] } | { error: string } {
  if (text.length > 1_000_000) return { error: 'The file is larger than 1 MB.' };
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim()), cells = (line: string) => [...line.matchAll(/("(?:[^"]|"")*"|[^,;\t]*)(?:[,;\t]|$)/g)].map((match) => match[1].replace(/^"|"$/g, '').replace(/""/g, '"').trim());
  const header = lines.findIndex((line) => cells(line).some((cell) => /^(symbol|ticker)$/i.test(cell)));
  const found = header >= 0 ? (() => { const at = cells(lines[header]).findIndex((cell) => /^(symbol|ticker)$/i.test(cell)); return lines.slice(header + 1).map((line) => cells(line)[at] || ''); })() : lines.flatMap(cells);
  const names = found.map((item) => item.replace(/^'/, '').toUpperCase()).filter(Boolean);
  if (!names.length) return { error: 'The file has no symbol. Use a column with the name Symbol or Ticker, or one symbol on each line.' };
  // Without a header, a cell with no letter is a number of another column, never a ticker.
  const good = (name: string) => SYMBOL.test(name) && /[A-Z]/.test(name);
  return { symbols: [...new Set(names.filter(good))].slice(0, 400), unread: [...new Set(names.filter((name) => !good(name)))].slice(0, 40) };
}
