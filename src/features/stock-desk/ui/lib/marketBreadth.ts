import type { Quote } from './api';
import { ageRetainedQuote } from './quoteStatus';

export function hasMove(quote?: Quote, now = Date.now()): quote is Quote & { dp: number } {
  return !!quote && Number.isFinite(quote.c) && quote.c > 0 && Number.isFinite(quote.dp) &&
    (!quote.sourceQuality || ['live', 'final'].includes(quote.sourceQuality)) && !ageRetainedQuote(quote, now).stale;
}

export function marketBreadth(quotes: Record<string, Quote>, symbols: string[], now = Date.now()) {
  const active = symbols.flatMap(symbol => {
    const quote = quotes[symbol];
    return hasMove(quote, now) ? [{ symbol, quote }] : [];
  });
  const up = active.filter(item => item.quote.dp > 0).length;
  const breadthPct = active.length ? Math.round(100 * up / active.length) : null;
  const averageMovePct = active.length ? active.reduce((sum, item) => sum + item.quote.dp, 0) / active.length : null;
  const ranked = [...active].sort((a, b) => b.quote.dp - a.quote.dp);
  return { active, breadthPct, averageMovePct, strongest: ranked[0], weakest: ranked.at(-1) };
}
