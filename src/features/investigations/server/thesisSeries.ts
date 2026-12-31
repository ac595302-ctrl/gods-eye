import { isGeneratedHistory, readPriceBars, type HistoryPacket } from '../../stock-desk/shared/candleEvidence';
import { THESIS_LIMITS, thesisSeriesImportSchema, type ThesisMeasure } from '../../../shared/investigationThesis';
import { parseLayerTable } from '../../world-map/runtime/computedLayer';

/** Imports a data series into a thesis (benchmark gap 8, 7 Dec 2026). Two sources, both read here and nowhere else:
 * - Stock Desk's daily price read for a symbol (the same provider, rules and cache as its chart). No model run.
 * - Two columns of a CSV or TSV table already retained in Analytics. The table is read from its retained original by its
 *   content revision, so the series names exactly what it came from.
 * A series keeps its source and unit; the unit of a table column is what the operator states, never a guess. Empty
 * values stay missing; an unreadable date or value, or two values for one date, refuse the import with the row. */

/** Stock Desk's chart read (legacyRuntime readChartCandles). */
export type SeriesChartRead = (input: { symbol: string; resolution: string; from: number; to: number }, signal?: AbortSignal) => Promise<HistoryPacket>;
type AnalyticsOriginal = { name: string; text: string } | { name: string; mime?: string; dataBase64: string };
/** Analytics' retained sources: their description and the exact original. */
export interface SeriesTableReader { get(id: string): { id: string; name: string; sourceRevision: string; format: string }; original(id: string): AnalyticsOriginal }
export interface SeriesReaders { chart?: SeriesChartRead; analytics?: SeriesTableReader }
export type NewThesisMeasure = Omit<ThesisMeasure, 'id'>;

const refuse = (statusCode: number, message: string) => Object.assign(Error(message), { statusCode });
const DAY_SECONDS = 86_400;
const TABLE_FORMATS = new Set(['csv', 'tsv']);

/** A cell as a calendar day: 2024-03-31, 2024/03/31, an ISO time (its UTC day) or a month, 2024-03 (its last day, when a
 * monthly value is complete). Day-first and month-first forms such as 03/04/2024 are ambiguous and are not read. */
export function seriesDay(text: string): string | null {
  const value = text.trim();
  let match = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(value);
  if (match) return validDay(+match[1], +match[2], +match[3]);
  match = /^(\d{4})-(\d{2})-(\d{2})[T ]\d{2}:\d{2}/.exec(value);
  if (match) { const at = Date.parse(value.replace(' ', 'T')); return Number.isFinite(at) ? new Date(at).toISOString().slice(0, 10) : null; }
  match = /^(\d{4})-(\d{2})$/.exec(value);
  if (match) { const year = +match[1], month = +match[2]; return month >= 1 && month <= 12 ? new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) : null; }
  return null;
}
function validDay(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : null;
}
/** A plain number, with optional thousands commas. Empty is missing. A unit or symbol in the cell (5%, $3) is not read:
 * the unit belongs to the series, so it is stated once rather than guessed from cells. */
export function seriesNumber(text: string): number | null | undefined {
  const value = text.trim();
  if (!value) return null;
  const plain = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(value) ? value.replace(/,/g, '') : value;
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(plain)) return undefined;
  const number = Number(plain);
  return Number.isFinite(number) ? number : undefined;
}

/** The dated values of two columns. Rows are numbered as a spreadsheet shows them (the header is row 1). */
export function tablePoints(headers: string[], rows: string[][], dateColumn: string, valueColumn: string) {
  const dateAt = headers.indexOf(dateColumn), valueAt = headers.indexOf(valueColumn);
  if (dateAt < 0 || valueAt < 0) throw refuse(400, `The table has no column named “${dateAt < 0 ? dateColumn : valueColumn}”.`);
  if (dateAt === valueAt) throw refuse(400, 'Choose two different columns for the date and the value.');
  const byDay = new Map<string, number>();
  let missing = 0;
  rows.forEach((row, index) => {
    const line = index + 2, dateText = row[dateAt] ?? '', valueText = row[valueAt] ?? '';
    if (!dateText.trim() && !valueText.trim()) return;
    const day = seriesDay(dateText);
    if (!day) throw refuse(400, `Row ${line} has “${dateText.trim() || 'no date'}” in “${dateColumn}”, which is not a date the series can read. Use YYYY-MM-DD, YYYY/MM/DD or YYYY-MM.`);
    const value = seriesNumber(valueText);
    if (value === undefined) throw refuse(400, `Row ${line} has “${valueText.trim()}” in “${valueColumn}”, which is not a plain number. Remove units and symbols from the column and state the unit once.`);
    if (value === null) { missing++; return; }
    if (byDay.has(day)) throw refuse(400, `Two rows give a value for ${day}. A series has one value per date.`);
    byDay.set(day, value);
  });
  const points = [...byDay].sort((a, b) => a[0] < b[0] ? -1 : 1) as Array<[string, number]>;
  return { points, missing };
}

const bounded = (points: Array<[string, number]>) => {
  if (!points.length) throw refuse(422, 'No dated values were found, so nothing was imported.');
  if (points.length > THESIS_LIMITS.points) throw refuse(413, `The series has ${points.length} dated values; a thesis series keeps at most ${THESIS_LIMITS.points}. Choose a shorter range.`);
  return points;
};
const readDay = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** Daily closes from Stock Desk's price read, from `fromSeconds` to now. One value per UTC trading day. The current UTC day
 * is left out: its price can still move, so it is not a close (the same rule as strategyResearch.ts). */
async function marketCloses(chart: SeriesChartRead, symbol: string, fromSeconds: number, nowSeconds: number, signal?: AbortSignal) {
  let read: Awaited<ReturnType<SeriesChartRead>>;
  try { read = await chart({ symbol, resolution: 'D', from: fromSeconds, to: nowSeconds }, signal); }
  catch { throw refuse(502, 'The price source is unavailable. Nothing was imported; retry later.'); }
  signal?.throwIfAborted();
  if (isGeneratedHistory(read)) throw refuse(502, 'The source returned generated history. Nothing was imported.');
  if (read.s === 'no_data' || !read.t?.length) return { read, points: [] as Array<[string, number]> };
  if (read.s !== 'ok' || !read.c || read.c.length !== read.t.length) throw refuse(502, 'The price source returned an incomplete history. Nothing was imported.');
  const byDay = new Map<string, number>(), today = Math.floor(nowSeconds / DAY_SECONDS) * DAY_SECONDS;
  if (read.t.length > 5000) throw refuse(413, 'Select a shorter price history.');
  if (read.o || read.h || read.l) {
    const checked = readPriceBars(read);
    if (checked.reason || checked.invalid || checked.conflicts || read.omittedBySource)
      throw refuse(502, 'The provider returned inconsistent observations. Nothing was imported.');
  }
  read.t.forEach((time, index) => {
    const close = read.c![index];
    if (!Number.isSafeInteger(time) || time <= 0 || time > 253402300799 || !Number.isFinite(close))
      throw refuse(502, 'This history contains an invalid date or price. Nothing was imported.');
    if (time >= today || time < fromSeconds) return;
    const date = new Date(time * 1000).toISOString().slice(0, 10);
    if (byDay.has(date) && byDay.get(date) !== close) throw refuse(502, 'This history contains conflicting closing prices. Nothing was imported.');
    byDay.set(date, close);
  });
  return { read, points: [...byDay].sort((a, b) => a[0] < b[0] ? -1 : 1) as Array<[string, number]> };
}
/** The unit the provider states: index points for an index, otherwise its currency. Without a currency the unit is unknown
 * and the series is refused rather than labelled with a guess. */
function marketUnit(read: { currency?: string; instrumentType?: string }, symbol: string) {
  if (read.instrumentType === 'INDEX') return 'index points';
  const currency = typeof read.currency === 'string' && /^[A-Za-z]{3}$/.test(read.currency.trim()) ? read.currency.trim().toUpperCase() : '';
  if (!currency) throw refuse(422, `The price source did not give the currency of ${symbol}, so the unit of its prices is unknown. Nothing was imported.`);
  return currency;
}
const marketSource = (symbol: string, read: { source?: string; retrievedAt?: string }, now: Date): NewThesisMeasure['source'] => {
  const retrievedAt = read.retrievedAt && Number.isFinite(Date.parse(read.retrievedAt)) ? new Date(read.retrievedAt).toISOString() : now.toISOString();
  const publisher = (read.source || 'Stock Desk price history').replace(/\s+daily price history$/i, '').slice(0, 120) || 'Stock Desk price history';
  return {
    title: `${symbol} daily closing price`, publisher,
    ...(/yahoo/i.test(publisher) ? { url: `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/history/` } : {}),
    note: `Daily closes read through Stock Desk on ${readDay(retrievedAt)}. Dates are UTC trading days; a close counts from the next day.`,
    ref: { kind: 'market', symbol, retrievedAt },
  };
};

/** Reads a new series. Nothing is saved here. */
export async function readThesisSeries(raw: unknown, readers: SeriesReaders, now: Date, signal?: AbortSignal): Promise<NewThesisMeasure> {
  const input = thesisSeriesImportSchema.parse(raw);
  if (input.from === 'market') {
    if (!readers.chart) throw refuse(503, 'Stock Desk price history is not available in this app.');
    const symbol = input.symbol.toUpperCase(), nowSeconds = Math.floor(now.getTime() / 1000);
    const { read, points } = await marketCloses(readers.chart, symbol, nowSeconds - input.years * 366 * DAY_SECONDS, nowSeconds, signal);
    if (!points.length) throw refuse(422, `The price source has no daily closes for ${symbol} in this range. Check the symbol in Stock Desk.`);
    return { label: input.label || `${symbol} daily close`, unit: marketUnit(read, symbol), source: marketSource(symbol, read, now), availableAfterDays: 1, points: bounded(points) };
  }
  if (!readers.analytics) throw refuse(503, 'Analytics tables are not available in this app.');
  let source: ReturnType<SeriesTableReader['get']>;
  try { source = readers.analytics.get(input.sourceId); } catch { throw refuse(404, 'That Analytics table is no longer retained.'); }
  if (!TABLE_FORMATS.has(source.format)) throw refuse(415, `“${source.name}” is not a CSV or TSV table. Import a delimited table in Analytics first.`);
  const original = readers.analytics.original(input.sourceId);
  if (!('text' in original)) throw refuse(415, `“${source.name}” is not stored as text, so its columns cannot be read.`);
  const table = parseLayerTable(original.text, source.name);
  if (table.truncated) throw refuse(413, `“${source.name}” has more rows than a series import reads. Filter it in Analytics first.`);
  const { points, missing } = tablePoints(table.headers, table.rows, input.dateColumn, input.valueColumn);
  return {
    label: input.label || input.valueColumn, unit: input.unit, availableAfterDays: input.availableAfterDays, points: bounded(points),
    source: {
      title: source.name, publisher: 'Analytics table',
      note: `Columns “${input.dateColumn}” and “${input.valueColumn}” of the retained table.${missing ? ` ${missing} row${missing === 1 ? ' has' : 's have'} no value and ${missing === 1 ? 'is' : 'are'} left out.` : ''}`.slice(0, 600),
      ref: { kind: 'analytics', sourceId: source.id, sourceRevision: source.sourceRevision, name: source.name.slice(0, 300), dateColumn: input.dateColumn, valueColumn: input.valueColumn },
    },
  };
}

/** The values after a market series' last kept date. Kept values never change: a view already written keeps reading
 * what it read. One exception: a series read before 25 Dec 2026 can end on the day it was read, with a price of an open
 * market. That one value is `corrected` when the day's close differs. */
export async function newerMarketValues(measure: ThesisMeasure, readers: SeriesReaders, now: Date, signal?: AbortSignal) {
  const ref = measure.source.ref;
  if (ref?.kind !== 'market') throw refuse(400, 'Only a Stock Desk price series reads newer values. A table is a fixed file; import its new version in Analytics.');
  if (!readers.chart) throw refuse(503, 'Stock Desk price history is not available in this app.');
  const last = measure.points.at(-1)![0], nowSeconds = Math.floor(now.getTime() / 1000), readThatDay = ref.retrievedAt?.slice(0, 10) === last;
  const { read, points } = await marketCloses(readers.chart, ref.symbol, Math.floor(Date.parse(last + 'T00:00:00Z') / 1000) + (readThatDay ? 0 : DAY_SECONDS), nowSeconds, signal);
  const added = points.filter(([day]) => day > last), close = readThatDay ? points.find(([day]) => day === last)?.[1] : undefined;
  const corrected = close !== undefined && close !== measure.points.at(-1)![1] ? [last, close] as [string, number] : undefined;
  if (measure.points.length + added.length > THESIS_LIMITS.points) throw refuse(413, `This series would pass ${THESIS_LIMITS.points} values. Import a shorter range as a new series.`);
  if ((added.length || corrected) && marketUnit(read, ref.symbol) !== measure.unit) throw refuse(409, `The price source now gives ${ref.symbol} in another unit, so newer values were not added.`);
  return { added, corrected, source: added.length || corrected ? { ...marketSource(ref.symbol, read, now), title: measure.source.title } : measure.source };
}

/** A short id from the label, unique in the thesis. */
export function seriesId(label: string, taken: ReadonlySet<string>) {
  const base = label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'series';
  let id = /^[a-z0-9]/.test(base) ? base : 's-' + base, n = 2;
  while (taken.has(id)) id = `${base.slice(0, 44)}-${n++}`;
  return id;
}
