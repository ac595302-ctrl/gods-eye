import { useEffect, useState } from 'react';
import { getCandles } from './api';
import { closedPriceBars, closePassed } from '../../shared/candleEvidence';
import { WindowCache } from '../../../../platform/windowCache';

export type DailyClose = { time: number; close: number };
const TTL = 6 * 3_600_000;
/** At most 80 symbols (about 40 KB each) and 4 MB. */
const cache = new WindowCache<{ at: number; closes: DailyClose[] }>('daily-closes', 80, 4 * 2 ** 20);

const fresh = (symbol:string, purpose='research') => {
  const kept=cache.get(purpose+':'+symbol);
  return kept && Date.now()-kept.at<TTL && !closePassed(symbol,kept.at) ? kept.closes : undefined;
};

/** The closes that are here already, for the first frame of a screen that opens again. */
export function keptDailyCloses(symbols: readonly string[]) {
  const result: Record<string, DailyClose[]> = {};
  for (const symbol of symbols) { const closes = fresh(symbol); if (closes) result[symbol] = closes; }
  return result;
}

/** About 400 days of source daily closes per symbol, shared by the Terminal, Portfolio risk and the options model: read
 * once per six hours, two requests at a time. A symbol the source cannot serve comes back empty, never filled in.
 * `onSymbol` hears each one as it arrives. */
export async function dailyCloses(symbols: string[], signal: AbortSignal, onSymbol?: (symbol: string, closes: DailyClose[]) => void, purpose:import('./api').MarketPurpose='research') {
  const result: Record<string, DailyClose[]> = {}, end = (Math.floor(Date.now() / 86_400_000) + 1) * 86_400, start = end - 400 * 86_400;
  const missing = [...new Set(symbols)].filter(symbol=>{
    const cached=fresh(symbol,purpose);
    if (!cached) return true;
    result[symbol]=cached;
    onSymbol?.(symbol,cached);
    return false;
  });
  for (let index = 0; index < missing.length; index += 2) {
    signal.throwIfAborted();
    await Promise.all(missing.slice(index, index + 2).map(async (symbol) => {
      const raw=await getCandles(symbol,'D',start,end,signal,purpose).catch(()=>null);
      signal.throwIfAborted();
      let closes:DailyClose[]=[];
      if(raw) try {
        closes=closedPriceBars(raw,symbol).map(row=>({time:row.time,close:row.close}));
        if (closes.length) cache.set(purpose+':'+symbol,{at:Date.parse(raw.retrievedAt!),closes});
      } catch { /* Unconfirmed history contributes no prices. */ }
      result[symbol] = closes;
      if (!signal.aborted) onSymbol?.(symbol, closes);
    }));
  }
  return result;
}

/** The daily closes of these symbols, each one as soon as it is read. A missing entry is still being read; an empty one
 * has no daily history at the source. */
export function useDailyCloses(symbols: readonly string[]) {
  const key = symbols.join('|'), [closes, setCloses] = useState<Record<string, DailyClose[]>>(() => keptDailyCloses(symbols));
  useEffect(() => {
    if (!key) return;
    const owner = new AbortController();
    void dailyCloses(key.split('|'), owner.signal, (symbol, rows) => setCloses((current) => current[symbol] === rows ? current : { ...current, [symbol]: rows })).catch(() => undefined);
    return () => owner.abort();
  }, [key]);
  return closes;
}
