import { Plus } from 'lucide-react';
import type { Quote } from '../../lib/api';
import type { DailyClose } from '../../lib/dailyCloses';
import { DeskMenu } from '../DeskMenu';
import { Search } from '../Search';
import { ClosesLine } from './ClosesLine';
import { shownPrice } from './InstrumentHead';

/** The desk's instruments in one row. A press puts one on the chart. */
export function TickerStrip({ symbols, quotes, closes, focus, pending, onFocus, onAdd }: { symbols: readonly string[]; quotes: Record<string, Quote>; closes: Record<string, DailyClose[]>; focus: string; pending: boolean; onFocus(symbol: string): void; onAdd(symbol: string): void }) {
  return <div className="desk-strip">
    <div className="desk-strip-row" role="group" aria-label="Terminal watchlist">
      {symbols.map((symbol) => {
        const { move, price } = shownPrice(symbol, quotes[symbol], closes[symbol], pending);
        return <button key={symbol} type="button" className="desk-strip-card" aria-pressed={symbol === focus} title={quotes[symbol]?.name || symbol} aria-label={`${symbol}, ${price}${move.value === null ? '' : `, ${move.label}`}`} onClick={() => onFocus(symbol)}>
          <b>{symbol}</b><span className={`desk-${move.tone}`}>{move.value === null ? price : move.label}</span>
          <ClosesLine closes={closes[symbol]} />
        </button>;
      })}
    </div>
    <DeskMenu label="Add an instrument" name="Add an instrument" className="desk-round" text={<Plus strokeWidth={1.5} aria-hidden="true" />}>{(close) => <Search onSelect={(symbol) => { onAdd(symbol); close(); }} />}</DeskMenu>
  </div>;
}
