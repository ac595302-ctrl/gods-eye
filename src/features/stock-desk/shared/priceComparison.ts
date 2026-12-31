import type { HistoryPacket } from './candleEvidence';

type Close = { time: number; close: number };
export type PriceSeries = { symbol: string; rows: readonly Close[]; evidence: PriceEvidence };
export type PriceEvidence = {
  source: string; zone: string; inferredZone: boolean; currency: string | null;
  adjustment: string; retrievedAt: string | null; exchange: string | null;
  received: number; rejected: number; conflicts: number; repeated: number; note?: string;
};

const calendars = new Map<string, Intl.DateTimeFormat>();
export function priceCalendar(zone: string) {
  let dates = calendars.get(zone);
  if (!dates) {
    dates = new Intl.DateTimeFormat('en-CA', {timeZone:zone, year:'numeric',month:'2-digit',day:'2-digit'});
    if (calendars.size >= 32) calendars.delete(calendars.keys().next().value!);
    calendars.set(zone, dates);
  }
  return (seconds: number) => dates.format(seconds * 1000);
}
const text = (item: unknown) => typeof item === 'string' && item.trim() ? item.trim().slice(0,320) : null;
export function priceEvidence(symbol: string, packet: HistoryPacket, check: {
  received: number; invalid: number; duplicates: number; conflicts: number;
}): PriceEvidence {
  const exchangeZone = text(packet.exchangeTimezone);
  const zone = exchangeZone || (/-USD$/.test(symbol) ? 'UTC' : 'America/New_York');
  try { priceCalendar(zone); } catch { throw Error('The provider supplied an unknown time zone.'); }
  const at = Date.parse(text(packet.retrievedAt) || '');
  return {
    source:text(packet.source) || 'Price history', exchange:text(packet.exchange),
    zone, inferredZone:!exchangeZone, currency:text(packet.currency), adjustment:text(packet.adjustment) || 'Adjustment unconfirmed',
    retrievedAt:Number.isFinite(at) ? new Date(at).toISOString() : null,
    received:check.received, rejected:check.invalid + (Number.isSafeInteger(packet.omittedBySource) && packet.omittedBySource! > 0 ? packet.omittedBySource! : 0),
    conflicts:check.conflicts, repeated:check.duplicates, note:text(packet.note) || undefined,
  };
}

/** One close per local calendar date. A conflicting close removes the entire
 * date regardless of iteration order. Dates align on the primary time axis. */
function dated(rows: readonly Close[], zone: string) {
  const day = priceCalendar(zone), map = new Map<string, Close | null>();
  for (const row of rows) {
    if (!Number.isSafeInteger(row.time) || row.time <= 0 || row.time > 253402300799) continue;
    const date = day(row.time), prior = map.get(date);
    if (!Number.isFinite(row.close) || row.close <= 0 || prior === null || (prior && prior.close !== row.close))
      map.set(date, null);
    else if (!prior || row.time < prior.time) map.set(date, row);
  }
  return map;
}
type Dates = ReturnType<typeof dated>;
function sharedDates(primary:Dates, peers:Dates[]) {
  return [...primary.keys()].filter(date => primary.get(date) && peers.every(map => map.get(date))).sort();
}
function rebase(primary:Dates, records:Dates, dates: string[]) {
  const start = records.get(dates[0])!.close;
  let peak = start, drawdown = 0;
  const points = dates.map(date => {
    const row = records.get(date)!;
    peak = Math.max(peak, row.close);
    drawdown = Math.min(drawdown, (row.close / peak - 1) * 100);
    return { time:primary.get(date)!.time, at:row.time, date, close:row.close, value:(row.close/start-1)*100 };
  });
  if (!points.every(row => Number.isFinite(row.value))) throw Error('Price change is outside the supported range.');
  const last = points[points.length-1];
  return { start, end:last.close, percent:last.value, drawdown, points };
}
export function rebasedSeries(own: readonly Close[], others: readonly (readonly Close[])[]) {
  const zone = 'America/New_York', primary = dated(own,zone), peers = others.map(rows=>dated(rows,zone));
  const dates = sharedDates(primary,peers);
  if (dates.length < 2) return null;
  const change = (series:Dates) => rebase(primary,series,dates).points.map(({time,value}) => ({time,value}));
  return { start:dates[0], own:change(primary), others:peers.map(change) };
}

/** At most three overlays. If a calendar is incompatible, retain the largest
 * comparable set, breaking ties by shared dates then the user's order. */
export function comparePrices(own:PriceSeries, others: readonly PriceSeries[]) {
  if (others.length>3) throw Error('Choose up to three comparison symbols.');
  const all = [own,...others];
  const byDate = all.map(row => dated(row.rows,row.evidence.zone));
  let indices:number[] = [], dates:string[] = [];
  for (let mask = (1<<others.length)-1; mask>0; mask--) {
    const candidate = others.flatMap((_,i)=>mask & (1<<(others.length-1-i)) ? [i+1] : []);
    if (candidate.length < indices.length) continue;
    const overlap = sharedDates(byDate[0],candidate.map(i=>byDate[i]));
    if (overlap.length<2 || (candidate.length===indices.length && overlap.length<=dates.length)) continue;
    indices=candidate; dates=overlap;
  }
  if (dates.length<2) return null;
  const lines = [0,...indices].map(i=>{
    const {symbol,rows,evidence} = all[i];
    return { symbol, evidence, since:dates[0], through:dates.at(-1)!, shared:dates.length, available:rows.length,
      ...rebase(byDate[0],byDate[i],dates) };
  });
  return { lines, excluded:others.filter((_,i)=>!indices.includes(i+1)).map(row=>row.symbol) };
}
export type ComparisonLine = NonNullable<ReturnType<typeof comparePrices>>['lines'][number];
