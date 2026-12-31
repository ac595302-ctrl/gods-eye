import { BoundedRetentionCache } from '../../../../platform/cache/server/boundedRetentionCache';
import { createOwnedReadCache } from '../alternative-data/ownedReadCache';
import { isGeneratedHistory, MAX_CHART_ROWS, readPriceBars, type HistoryPacket } from '../../shared/candleEvidence';
import { closePassed } from '../../shared/candleEvidence';
import { ReadSlots } from './readSlots';

const intervals = { '1':'1m', '5':'5m', '15':'15m', '30':'30m', '60':'60m', D:'1d', W:'1wk', M:'1mo' } as const;
export type HistoryRequest = { symbol: string; resolution: string; from: number; to: number };
type Window = HistoryRequest & { interval: typeof intervals[keyof typeof intervals]; minutes: number };
type Acquisition = (request: Window, signal: AbortSignal) => Promise<HistoryPacket>;
const invalid = (message: string) => Object.assign(Error(message), {statusCode: 400});
function historyWindow(input: HistoryRequest): Window {
  const {from, to, resolution} = input, symbol = typeof input.symbol === 'string' ? input.symbol.trim().toUpperCase() : '';
  if (!/^[A-Z0-9.^=-]{1,24}$/.test(symbol) || !/[A-Z0-9]/.test(symbol))
    throw invalid('Choose a single research symbol.');
  if (!Object.prototype.hasOwnProperty.call(intervals, resolution))
    throw invalid('Choose a supported chart interval.');
  const interval = intervals[resolution as keyof typeof intervals];
  const minutes = interval.endsWith('m') ? parseInt(interval, 10) : 0;
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from <= 0 || to <= from ||
      to > Math.floor(Date.now()/1000) + 86_400)
    throw invalid('Choose a valid start and end time.');
  const span = minutes ? minutes * 60 * MAX_CHART_ROWS : 12 * 366 * 86_400;
  if (to - from > span) throw invalid('Choose a shorter price history or a wider interval.');
  return {symbol, resolution, from, to, interval, minutes};
}

type Quote = { date?: Date; open?: number; high?: number; low?: number; close?: number; volume?: number | null };
type DailyResult = { quotes?: Quote[]; meta?: { symbol?: string; currency?: string; instrumentType?: string;
  exchangeName?: string; exchangeTimezoneName?: string; dataGranularity?: string } };
export function dailyPacket(result: DailyResult, symbol: string, interval: string) {
  const {quotes = [], meta = {}} = result;
  if (!Array.isArray(quotes) || quotes.length > MAX_CHART_ROWS)
    throw Error('Unexpected size of price history.');
  if ((meta.symbol && meta.symbol.toUpperCase() !== symbol.toUpperCase()) ||
      (meta.dataGranularity && meta.dataGranularity !== interval))
    throw Error('The price history did not match the requested instrument or interval.');
  const text = (v: unknown) => typeof v === 'string' && v.trim().length <= 90 ? v.trim() || undefined : undefined;
  const data: Required<Pick<HistoryPacket,'t'|'o'|'h'|'l'|'c'|'v'>> = {t:[],o:[],h:[],l:[],c:[],v:[]};
  for (const q of quotes) {
    if (!(q?.date instanceof Date) || !Number.isFinite(q.date.getTime()) ||
        ![q.open,q.high,q.low,q.close].every(Number.isFinite)) continue;
    data.t.push(Math.floor(q.date.getTime()/1000));
    data.o.push(q.open!); data.h.push(q.high!); data.l.push(q.low!); data.c.push(q.close!);
    data.v.push(q.volume ?? null);
  }
  const cadence = interval === '1wk' ? 'weekly' : interval === '1mo' ? 'monthly' : 'daily';
  return { ...data, omittedBySource:quotes.length - data.t.length,
    s:data.t.length ? 'ok' : 'no_data', source:`Yahoo Finance ${cadence} price history`,
    retrievedAt:new Date().toISOString(), currency:text(meta.currency),
    providerSymbol:text(meta.symbol)?.toUpperCase(), providerInterval:text(meta.dataGranularity),
    instrumentType:text(meta.instrumentType), exchange:text(meta.exchangeName),
    exchangeTimezone:text(meta.exchangeTimezoneName),
    adjustment:'Provider close · adjustment unconfirmed',
    note: data.t.length ? 'Latest interval may be incomplete.' : 'No provider observations for this range.' };
}

function newlyClosed(data: HistoryPacket, symbol:string) {
  if (data.resolution!=='D') return false;
  const received = Date.parse(data.retrievedAt || '');
  return !Number.isFinite(received) || closePassed(symbol, received);
}

/** Exact windows share one provider acquisition across charts, rule checks, research and investigations.
 * The byte-bounded cache owns completed packets. The pending map holds no second copy. */
export class HistoryOwner {
  private readonly slots = new ReadSlots(3, 45);
  private readonly pending = createOwnedReadCache<HistoryPacket>({ ttlMs:0, maxEntries:0, maxInflight:48 });
  private readonly kept = new BoundedRetentionCache<{until:number;data:HistoryPacket}>(
    {maxEntries:128, maxBytes:8 * 1024 * 1024}, item => item.until);
  constructor(private readonly acquire:Acquisition) {}
  clear() { this.pending.clear(); this.kept.clear(); }
  async read(input: HistoryRequest, consumer?: AbortSignal) {
    consumer?.throwIfAborted();
    const request = historyWindow(input);
    const { symbol,resolution,minutes,from,to } = request;
    const key = [symbol,resolution,from,to].join(':');
    const hit=this.kept.get(key);
    if (hit && !newlyClosed(hit.data,symbol)) return hit.data;
    const deadline = AbortSignal.timeout(25_000);
    return this.pending.read(key, consumer ? AbortSignal.any([consumer,deadline]) : deadline, async owner => {
      const signal=AbortSignal.any([owner,AbortSignal.timeout(25_000)]);
      await this.slots.acquire(signal);
      try {
        signal.throwIfAborted();
        const packet = await this.acquire(request,signal);
        signal.throwIfAborted();
        if (isGeneratedHistory(packet) || !['ok','no_data'].includes(packet.s || ''))
          throw Error('The source supplied no usable price history.');
        const data = {...packet,symbol,resolution,requestedFrom:from,requestedTo:to};
        const checked = readPriceBars(data);
        if (checked.received > MAX_CHART_ROWS) throw invalid('Choose a shorter history range.');
        if (data.s === 'ok' && !checked.rows.length)
          throw Error('The provider supplied no usable observations.');
        if (checked.rows.length && !checked.invalid && !checked.conflicts && !data.omittedBySource)
          this.kept.set(key,{until:Date.now()+(minutes ? 10_000 : 90_000), data});
        return data;
      } finally { this.slots.release(); }
    }, () => false);
  }
}
