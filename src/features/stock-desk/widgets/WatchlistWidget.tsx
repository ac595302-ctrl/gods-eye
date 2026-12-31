import React from 'react';
import { priceText } from '../ui/lib/marketNumbers';
import { currentTrade, plausibleClose } from '../shared/quoteTiming';
import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import { useWidgetRead, widgetJson, useReportEmpty } from '../../../platform/widgets/widgetRead';
import { WidgetHead, WidgetProblem, WidgetWaiting } from '../../../platform/widgets/WidgetParts';
import { formatQuoteMove, getQuoteDisplayStatus, hasRealtimeQuote, type QuoteStatusInput } from '../ui/lib/quoteStatus';
import { useWidgetWatchlist, watchlistCacheKey, scopedWatchlistRows } from './watchlist';

type Quote = NonNullable<QuoteStatusInput> & { symbol: string; name?: string; c: number; dp?: number; currency?: string; session?: string };
const price = (value: number) => value < 1e-7 ? value.toPrecision(4) : priceText(value);
function quoteStatus(quote: Quote, now: number) {
  const receipt = quote.receivedAt, observed = quote.marketTimestamp;
  const valid = Number.isSafeInteger(receipt) && Number.isSafeInteger(observed) &&
    observed! > 0 && observed! <= receipt! && receipt! <= now &&
    (quote.sourceQuality === 'live' ? currentTrade(observed, now, quote.session)
      : quote.sourceQuality === 'final' && plausibleClose(observed, now, quote.session));
  return getQuoteDisplayStatus(valid ? quote : { ...quote, stale: true }, now);
}
const shownTime = (value: number | undefined) => Number.isFinite(value) && value! > 0
  ? new Date(value!).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : null;

export default React.memo(function WatchlistWidget({ variant, onOpen, onEmpty, refreshKey = 0 }: FeatureWidgetProps) {
  const symbols = useWidgetWatchlist(), asked = symbols.filter(hasRealtimeQuote).slice(0, 32);
  useReportEmpty(!symbols.length, onEmpty);
  const read = useWidgetRead<Record<string, Quote>>(watchlistCacheKey('watchlist', asked),
    signal => asked.length ? widgetJson('/api/quotes?symbols=' + encodeURIComponent(asked.join(',')), signal, 'The quote source did not answer.') : Promise.resolve({}),
    { refreshKey, freshMs: 60_000, refreshWhileVisible: true });
  const now = Date.now(), rows = scopedWatchlistRows(asked, read.value);
  const statuses = rows.map(quote => ({ quote, status: quoteStatus(quote, now) }));
  const usable = statuses.filter(item => item.status.quality === 'live' || item.status.quality === 'final');
  const missing = asked.length - rows.length;
  const statusText = read.refreshing || read.state === 'reading' ? 'Checking prices'
    : !rows.length ? 'Prices unavailable'
      : read.state === 'failed' || usable.length !== rows.length ? 'Last available quotes'
        : usable.every(item => item.status.quality === 'final') ? 'Latest close' : 'Current quotes';
  return <section className="cw-card cw-watchlist" aria-label="Watchlist widget">
    <WidgetHead title="Watchlist" onOpen={() => onOpen()} openLabel="Open Stock Desk">
      <span className="cw-when">{statusText}</span>
    </WidgetHead>
    {!read.value ? read.state === 'failed' ? <WidgetProblem onRetry={read.retry}>{read.problem}</WidgetProblem> : <WidgetWaiting label="Reading the prices" rows={Math.min(5, asked.length || 4)} height={44} /> : null}
    {rows.length > 0 && <ul className="cw-quotes">{statuses.slice(0, variant === 'detail' ? 10 : 5).map(({ quote, status }) => {
      const move = formatQuoteMove(quote.dp), at = shownTime(status.marketTimestamp);
      const time = at ? ' · ' + at : shownTime(status.receivedAt) ? ' · retrieved ' + shownTime(status.receivedAt) : '';
      const currency = quote.currency && /^[A-Z]{3}$/.test(quote.currency) ? quote.currency : undefined;
      const label = read.state === 'failed' && status.quality !== 'final' ? 'Last observation' : status.label;
      return <li key={quote.symbol}><button type="button" onClick={() => onOpen({ investigationContext: { kind: 'market', title: quote.name || quote.symbol, symbol: quote.symbol } })}
        aria-label={`Open ${quote.name || quote.symbol}: ${price(quote.c)} ${currency || 'currency unavailable'}, ${move.label}, ${label}`}>
        <span><strong>{quote.symbol}</strong>{quote.name && quote.name !== quote.symbol && <small>{quote.name}</small>}<small>{label}{time}</small></span>
        <span className="cw-quote-price">{price(quote.c)}{currency ? ' ' + currency : ''}<b data-move={move.tone === 'neutral' ? undefined : move.tone}>{move.label}</b></span>
      </button></li>;
    })}</ul>}
    {read.value && !rows.length && <p className="cw-quiet">{asked.length ? 'No qualified price for the selected symbols.' : 'No supported real-time symbols on this watchlist.'}</p>}
    {asked.length > 0 && symbols.length > asked.length && <p className="cw-quiet">Checking {asked.length} of {symbols.length} symbols with available coverage and batch limits.</p>}
    {read.value && missing > 0 && <p className="cw-quiet">{missing} selected {missing === 1 ? 'symbol' : 'symbols'} without a price.</p>}
    {read.value && read.state === 'failed' && <p className="cw-quiet">Price refresh failed. <button type="button" className="cw-inline" onClick={read.retry}>Try again</button></p>}
  </section>;
});
