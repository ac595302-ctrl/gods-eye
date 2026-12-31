import { hasRealtimeQuote } from './quoteStatus';

export const PORTFOLIO_BATCH = 32;
export const QUOTE_INTERVAL = 60_000;

/** Honor the shared quote endpoint's single-batch limit. Prefer the visible
 * account, reserving up to eight places for waiting orders. Oldest attempts
 * come first, including failed reads, so missing prices cannot starve peers. */
export function nextPortfolioBatch(visible: string[], pending: string[], checked: ReadonlyMap<string,number>, now: number) {
  const due = (list: string[]) => [...new Set(list)].filter(symbol => hasRealtimeQuote(symbol) &&
    (!checked.has(symbol) || now - checked.get(symbol)! >= QUOTE_INTERVAL || now < checked.get(symbol)!))
    .sort((a,b) => (checked.get(a) ?? 0) - (checked.get(b) ?? 0));
  const active = due(visible), waiting = due(pending);
  return [...new Set([...active.slice(0,24), ...waiting.slice(0,8), ...active, ...waiting])].slice(0,PORTFOLIO_BATCH);
}
