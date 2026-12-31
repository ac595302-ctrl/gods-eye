import {completedSessions, sessionClose, sessionDay} from './chartIndicators';
import {isTradingDay} from './marketCalendar';
/** Shared observation check for the chart, model tools, alerts and historical replay.
 * A missing volume is different from an observed zero. A contradictory pair is
 * withheld, never settled by arrival order. */
export type HistoryPacket = {
  s?: string;
  symbol?: string;
  source?: string;
  retrievedAt?: string;
  note?: string;
  t?: number[];
  o?: number[];
  h?: number[];
  l?: number[];
  c?: number[];
  v?: (number | null)[];
  volumeAvailable?: boolean;
  currency?: string;
  instrumentType?: string;
  exchange?: string;
  exchangeTimezone?: string;
  /** Returned by the exchange data provider, distinct from our requested alias. */
  providerSymbol?: string;
  providerInterval?: string;
  resolution?: string;
  requestedFrom?: number;
  requestedTo?: number;
  adjustment?: string;
  omittedBySource?: number;
};

export type PriceBar = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
};

export const MAX_CHART_ROWS = 5000;
/** Only these three display names intentionally request a different provider symbol.
 * Keep the alias and the provider response distinct in retained evidence. */
export function marketProviderSymbol(requested: string) {
  switch (requested) {
    case 'VIX': return '^VIX';
    case 'DXY': return 'DX-Y.NYB';
    case 'US10Y': return '^TNX';
    default: return requested;
  }
}
export const isGeneratedHistory = (packet: Pick<HistoryPacket, 's' | 'source'>) =>
  packet?.s === 'fallback' || (typeof packet?.source === 'string' &&
    /^ALCO deterministic chart guardrail/i.test(packet.source.trim()));

export function readPriceBars(raw: HistoryPacket | null | undefined, max = MAX_CHART_ROWS) {
  const received = Array.isArray(raw?.t) ? raw.t.length : 0;
  const rejected = (reason: string) => ({ rows: [] as PriceBar[], received, invalid: received, duplicates: 0, conflicts: 0, reason });
  if (!raw || raw.s !== 'ok' || isGeneratedHistory(raw)) return rejected('No confirmed provider history.');
  if (received > max) return rejected('Choose a shorter history range.');
  if (!received || ![raw.c, raw.o, raw.h, raw.l].every(Array.isArray)) return rejected('No complete price observations.');
  const unique = new Map<number, PriceBar | null>();
  const oversized = [raw.o,raw.h,raw.l,raw.c,raw.v].some(field => Array.isArray(field) && field.length > received);
  let invalid = oversized ? 1 : 0, duplicates = 0, conflicts = 0;
  for (let index = 0; index < received; index++) {
    const time = raw.t![index], open = raw.o![index], high = raw.h![index], low = raw.l![index], close = raw.c![index];
    const volume = raw.volumeAvailable === false || !Array.isArray(raw.v) ? null : raw.v[index] ?? null;
    if (!Number.isSafeInteger(time) || time <= 0 || time > 253402300799 ||
        (raw.requestedFrom != null && time < raw.requestedFrom) ||
        (raw.requestedTo != null && time > raw.requestedTo) ||
        ![open, high, low, close].every(Number.isFinite) ||
        (raw.instrumentType !== 'FUTURE' && raw.instrumentType !== 'SPREAD' && low <= 0) ||
        high < Math.max(open, close) || low > Math.min(open, close) ||
        (volume != null && (!Number.isFinite(volume) || volume < 0))) {
      invalid++;
      continue;
    }
    const existing = unique.get(time);
    if (existing === undefined) unique.set(time, { time, open, high, low, close, volume });
    else {
      duplicates++;
      if (!existing) continue;
      if (existing.open !== open || existing.high !== high || existing.low !== low || existing.close !== close ||
          (existing.volume != null && volume != null && existing.volume !== volume)) {
        unique.set(time, null);
        conflicts++;
      } else existing.volume ??= volume;
    }
  }
  const rows = [...unique.values()].filter((row): row is PriceBar => row !== null).sort((a, b) => a.time - b.time);
  return { rows, received, invalid, duplicates, conflicts, reason: rows.length ? null : 'No usable price observations.' };
}

const observationFields = new Set([
  's','source','symbol','retrievedAt','note','t','o','h','l','c','v','volumeAvailable','currency',
  'instrumentType','exchange','exchangeTimezone','providerSymbol','providerInterval','resolution','requestedFrom','requestedTo','adjustment','omittedBySource',
]);
export function assessHistory(data:HistoryPacket, params:URLSearchParams) {
  const bounded = params.has('from') || params.has('to');
  const from = Number(params.get('from')), to = Number(params.get('to'));
  const mismatch = Object.keys(data).some(key=>!observationFields.has(key)) ||
    (params.has('resolution') && !/^(1|5|15|30|60|D|W|M)$/.test(params.get('resolution')!)) ||
    (bounded && (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from <= 0 || from >= to)) ||
    (data.requestedFrom != null && data.requestedFrom !== from) ||
    (data.requestedTo != null && data.requestedTo !== to) ||
    (data.resolution != null && data.resolution !== params.get('resolution')) ||
    (data.providerSymbol != null && data.providerSymbol !== marketProviderSymbol(params.get('symbol')?.toUpperCase() || '')) ||
    (data.providerInterval != null && data.providerInterval !== ({D:'1d',W:'1wk',M:'1mo'} as Record<string,string>)[params.get('resolution')||'']) ||
    (data.symbol != null && data.symbol !== params.get('symbol')?.toUpperCase()) ||
    ['symbol','from','to','resolution'].some(key=>params.getAll(key).length > 1);
  // A retained legacy range packet can be larger than one interactive chart.
  const check = readPriceBars(bounded ? {...data,requestedFrom:from,requestedTo:to} : data,
    bounded ? MAX_CHART_ROWS : 100_000);
  const accepted = !mismatch && check.rows.length>0 && !check.invalid && !check.conflicts && !data.omittedBySource;
  return { mismatch, accepted, rows: check.rows };
}

/** A rule must never silently bridge a gap caused by a rejected observation. */
export function technicalHistory(raw: HistoryPacket) {
  const checked = readPriceBars(raw);
  if (checked.reason || checked.invalid || checked.conflicts || raw.omittedBySource)
    throw Error('The provider did not supply a consistent history for this rule.');
  return checked.rows;
}

/** A pre-close download cannot become a final price by sitting in the cache.
 * Daily technical alerts are limited to the calendars we can verify. */
export function closedPriceBars(raw:HistoryPacket, symbol:string, strict=false, now=Date.now()) {
  const bars = technicalHistory(raw);
  const received=Date.parse(raw.retrievedAt || '');
  if (!Number.isFinite(received) || received > now+1000) throw Error('Missing or invalid retrieval time.');
  const crypto = /-USD$/.test(symbol);
  if (!crypto && raw.exchangeTimezone && raw.exchangeTimezone!=='America/New_York')
    throw Error('This exchange calendar is unavailable.');
  const rows = completedSessions(bars, symbol, Math.min(received, now));
  if (!strict) return rows;
  const session = (time:number) => crypto ? new Date(time*1000).toISOString().slice(0,10) : sessionDay(time);
  let prior: number|undefined;
  for (const row of rows) {
    const day=session(row.time), date=Date.parse(day+'T00:00:00Z');
    if (!crypto && !isTradingDay(day)) throw Error('Unrecognized trading session.');
    if (prior!=null) {
      if (date<=prior || date-prior>7*86400000) throw Error('Missing or repeated session.');
      for(let t=prior+86400000;t<date;t+=86400000) {
        if (crypto || isTradingDay(new Date(t).toISOString().slice(0,10))) throw Error('Incomplete daily history.');
      }
    }
    prior=date;
  }
  return rows;
}

export function closePassed(symbol:string, checkedAt:number, now=Date.now()) {
  if (now<checkedAt || now-checkedAt>=86_400_000) return true;
  const seconds = Math.floor(checkedAt/1000);
  const at = sessionClose(seconds,symbol)*1000;
  return at > checkedAt && at <= now;
}
