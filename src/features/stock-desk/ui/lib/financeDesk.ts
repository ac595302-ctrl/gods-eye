import { marketBreadth } from './marketBreadth';
import { macroSeries, type MacroSeries } from './officialMacro';
import type { NewsArticle, Quote } from './api';
import { compactNumber } from './marketIntelligence';

export type FinanceDeskAlert = {
  id: string;
  symbol: string;
  severity: 'info' | 'watch' | 'risk' | 'critical';
  title: string;
  rationale: string;
  metric: string;
};

export type MarketEventAttribution = {
  symbol: string;
  headline: string;
  source: string;
  relevance: number;
  reason: string;
};

export type PortfolioRiskSnapshot = {
  breadthPct: number | null;
  averageMovePct: number | null;
  /** Official daily observations with their dates; none of these has a free real-time quote. */
  macroPressure: {
    vixClose?: { value: number; date: string; change?: number };
    dollarIndex?: { value: number; date: string; changePct?: number };
    tenYear?: { value: number; date: string; changeBp?: number };
    summary: string;
  };
  movers: {
    strongest?: { symbol: string; movePct: number; price: number };
    weakest?: { symbol: string; movePct: number; price: number };
  };
  alerts: FinanceDeskAlert[];
  attribution: MarketEventAttribution[];
};

function symbolRegex(symbol: string) {
  return new RegExp(`(^|[^a-z0-9])${symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i');
}

function classifyAlert(symbol: string, quote: Quote): FinanceDeskAlert | null {
  if (!Number.isFinite(quote.dp)) return null;
  const move = quote.dp!;
  const absMove = Math.abs(move);
  if (absMove < 2) return null;
  const severity: FinanceDeskAlert['severity'] = absMove >= 8 ? 'critical' : absMove >= 4 ? 'risk' : 'watch';
  return {
    id: `alert-${symbol}-${Math.round(absMove * 100)}`,
    symbol,
    severity,
    title: `${symbol} ${move >= 0 ? 'surge' : 'drawdown'} ${move.toFixed(2)}%`,
    rationale: `${symbol} moved ${move.toFixed(2)}% versus previous close. Treat as an ALCO catalyst candidate and route to Intel Search if unsupported by obvious news.`,
    metric: `price ${quote.c?.toFixed?.(2) || '--'} · volume ${compactNumber(quote.v)}`,
  };
}

function attributeNews(symbols: string[], news: NewsArticle[] = []): MarketEventAttribution[] {
  const output: MarketEventAttribution[] = [];
  for (const item of news.slice(0, 80)) {
    const text = `${item.headline} ${item.summary} ${item.related}`.trim();
    for (const symbol of symbols) {
      if (!symbolRegex(symbol).test(text)) continue;
      const headlineHit = symbolRegex(symbol).test(item.headline) ? 0.42 : 0;
      const summaryHit = symbolRegex(symbol).test(item.summary) ? 0.26 : 0;
      const relatedHit = symbolRegex(symbol).test(item.related) ? 0.22 : 0;
      const relevance = Math.min(0.98, 0.24 + headlineHit + summaryHit + relatedHit);
      output.push({
        symbol,
        headline: item.headline,
        source: item.source || 'Market Wire',
        relevance,
        reason: headlineHit ? 'symbol appears in headline' : relatedHit ? 'symbol appears in related tickers' : 'symbol appears in summary',
      });
    }
  }
  return output.sort((left, right) => right.relevance - left.relevance).slice(0, 16);
}

export function computePortfolioRiskSnapshot(args: {
  quotes: Record<string, Quote>;
  watchlist: string[];
  news?: NewsArticle[];
  macro?: MacroSeries[];
}): PortfolioRiskSnapshot {
  const symbols = Array.from(new Set(args.watchlist.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean)));
  const { active, breadthPct, averageMovePct, strongest, weakest } = marketBreadth(args.quotes, symbols);
  const vix = macroSeries(args.macro, 'VIXCLS'), dollar = macroSeries(args.macro, 'DTWEXBGS'), tenYear = macroSeries(args.macro, 'DGS10');
  const change = (row?: MacroSeries) => row?.latest && row.previous ? row.latest.value - row.previous.value : undefined;
  const vixClose = vix?.latest ? { value: vix.latest.value, date: vix.latest.date, change: change(vix) } : undefined;
  const dollarIndex = dollar?.latest ? { value: dollar.latest.value, date: dollar.latest.date, changePct: dollar.previous?.value ? (change(dollar)! / dollar.previous.value) * 100 : undefined } : undefined;
  const tenYearYield = tenYear?.latest ? { value: tenYear.latest.value, date: tenYear.latest.date, changeBp: change(tenYear) === undefined ? undefined : Math.round(change(tenYear)! * 100) } : undefined;
  const parts = [
    vixClose && `VIX close ${vixClose.value.toFixed(2)} on ${vixClose.date}${vixClose.change !== undefined ? ` (${vixClose.change >= 0 ? '+' : ''}${vixClose.change.toFixed(2)})` : ''}`,
    tenYearYield && `10-year Treasury ${tenYearYield.value.toFixed(2)}% on ${tenYearYield.date}${tenYearYield.changeBp !== undefined ? ` (${tenYearYield.changeBp >= 0 ? '+' : ''}${tenYearYield.changeBp} bp)` : ''}`,
    dollarIndex && `broad dollar index ${dollarIndex.value.toFixed(2)} on ${dollarIndex.date}${dollarIndex.changePct !== undefined ? ` (${dollarIndex.changePct >= 0 ? '+' : ''}${dollarIndex.changePct.toFixed(2)}%)` : ''}`,
  ].filter(Boolean);
  const alerts = active.map((item) => classifyAlert(item.symbol, item.quote)).filter((item): item is FinanceDeskAlert => Boolean(item));

  return {
    breadthPct,
    averageMovePct,
    macroPressure: { vixClose, dollarIndex, tenYear: tenYearYield, summary: parts.length ? parts.join('; ') + '.' : 'Official daily series not loaded.' },
    movers: {
      strongest: strongest ? { symbol: strongest.symbol, movePct: strongest.quote.dp, price: strongest.quote.c } : undefined,
      weakest: weakest ? { symbol: weakest.symbol, movePct: weakest.quote.dp, price: weakest.quote.c } : undefined,
    },
    alerts,
    attribution: attributeNews(symbols, args.news),
  };
}
