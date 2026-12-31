import { useQuoteMap } from '../../stock-desk/ui/components/LiquidMarketWidgets';
import { formatQuoteMove, getQuoteDisplayStatus } from '../../stock-desk/ui/lib/quoteStatus';
import { DiscoveryScoreboard } from './DiscoveryTopicContext';
import ForYouWeather from './ForYouWeather';

const NAMES: Record<string, string> = { SPY: 'S&P 500 ETF', QQQ: 'Nasdaq 100 ETF', NVDA: 'NVIDIA', 'BTC-USD': 'Bitcoin', MSFT: 'Microsoft', GOOGL: 'Alphabet', AMD: 'AMD' };

/** The line over the front page, as a newspaper has one: the markets and the person's weather, or the day's games. Only
 * numbers that are known are shown; each one opens its own place in the app. */
export default function DiscoveryContext({ category, onMarket, onSports, onLocationTopic }: { category: string; onMarket(symbol: string): void; onSports?(): void; onLocationTopic(city: string): void }) {
  if (category === 'SPORTS') return <aside className="foryou-strip-block" aria-label="Sports context"><DiscoveryScoreboard onSports={onSports} /></aside>;
  if (category === 'CYBERSECURITY') return null;
  return <aside className="foryou-strip" aria-label="Markets and local context"><Markets category={category} onMarket={onMarket} /><ForYouWeather onReporting={onLocationTopic} /></aside>;
}

/** The room of a price and of its move before they are there, as wide as they usually are: the names beside them stay. */
const PRICE_ROOM = (symbol: string) => symbol === 'BTC-USD' ? '00,000.00' : '000.00';

function Markets({ category, onMarket }: { category: string; onMarket(symbol: string): void }) {
  const symbols = category === 'TECHNOLOGY' ? ['NVDA', 'MSFT', 'GOOGL', 'AMD'] : ['SPY', 'QQQ', 'NVDA', 'BTC-USD'];
  const { quotes, loading } = useQuoteMap(symbols, 90_000);
  return <>{symbols.map(symbol => {
    const quote = quotes[symbol], move = formatQuoteMove(quote?.dp), status = getQuoteDisplayStatus(quote);
    return <button type="button" key={symbol} className="foryou-strip-item" onClick={() => onMarket(symbol)} aria-label={`Open ${symbol} in Stock Desk`} title={quote ? `${quote.name || NAMES[symbol]} · ${status.provider} · ${status.detail}` : NAMES[symbol]}>
      <span>{NAMES[symbol]}</span>{(quote || loading) && <b data-room={PRICE_ROOM(symbol)}><span>{quote?.c.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span></b>}{(quote ? move.value !== null : loading) && <em data-room="+0.00%" data-tone={quote && move.tone}><span>{quote && move.label}</span></em>}
    </button>;
  })}</>;
}
