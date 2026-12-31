import { memo, useMemo, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowUpRight, Trash2 } from 'lucide-react';
import LoadingSkeleton from '../../../../../shared/ui/LoadingSkeleton';
import type { Quote } from '../../lib/api';
import type { DailyClose } from '../../lib/dailyCloses';
import { compactFlowNumber, marketFlowForEvidence, type MarketFlowSnapshot } from '../../lib/marketFlow';
import { compactAnalysisNumber, consensusLabel, type MarketAnalysisSnapshot } from '../../lib/marketAnalysis';
import { compactNumber, type computeAlcoPulse } from '../../lib/marketIntelligence';
import { priceText } from '../../lib/marketNumbers';
import { formatQuoteMove } from '../../lib/quoteStatus';
import AssetIdentity from '../AssetIdentity';
import { shownPrice } from './InstrumentHead';

export type TerminalTab = 'quotes' | 'flow' | 'news' | 'memory' | 'market';
export const TERMINAL_TABS: Array<{ id: TerminalTab; label: string }> = [{ id: 'quotes', label: 'Quotes' }, { id: 'flow', label: 'Volume & depth' }, { id: 'news', label: 'News' }, { id: 'memory', label: 'Memory' }, { id: 'market', label: 'Market' }];
/** One row of tabs for everything else the Terminal knows: one part is open at a time. */
export function TerminalTabs({ tab, onTab, end, children }: { tab: TerminalTab; onTab(tab: TerminalTab): void; end: ReactNode; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  const move = (event: KeyboardEvent) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = TERMINAL_TABS[(TERMINAL_TABS.findIndex((item) => item.id === tab) + step + TERMINAL_TABS.length) % TERMINAL_TABS.length];
    onTab(next.id); row.current?.querySelector<HTMLElement>(`[data-tab="${next.id}"]`)?.focus();
  };
  return <section className="desk-tools-area" aria-label="More about these instruments">
    <div className="desk-tools-bar"><div ref={row} className="ge-tabs" role="tablist" aria-label="More about these instruments" onKeyDown={move}>{TERMINAL_TABS.map((item) => <button key={item.id} type="button" role="tab" id={`terminal-tab-${item.id}`} data-tab={item.id} className="ge-tab" aria-selected={tab === item.id} aria-controls="terminal-tab-panel" tabIndex={tab === item.id ? 0 : -1} onClick={() => onTab(item.id)}>{item.label}</button>)}</div>{end}</div>
    <div id="terminal-tab-panel" role="tabpanel" aria-labelledby={`terminal-tab-${tab}`}>{children}</div>
  </section>;
}

function SymbolCell({ symbol, name, onFocus }: { symbol: string; name?: string; onFocus(symbol: string): void }) {
  return <th scope="row"><button type="button" className="desk-board-name" onClick={() => onFocus(symbol)}><AssetIdentity symbol={symbol} /><span><b>{symbol}</b>{name && name !== symbol && <small>{name}</small>}</span></button></th>;
}
/** Every instrument of the strip with its session: the place of the price between the day's low and high, and volume. */
export const QuoteBoard = memo(function QuoteBoard({ symbols, quotes, closes, focus, pending, onFocus, onRemove, onOpen }: { symbols: string[]; quotes: Record<string, Quote>; closes: Record<string, DailyClose[]>; focus: string; pending: boolean; onFocus(symbol: string): void; onRemove(symbol: string): void; onOpen?(symbol: string): void }) {
  return <section className="ge-card desk-board" aria-label="Terminal quote board"><table>
    <thead><tr><th scope="col">Instrument</th><th scope="col">Price</th><th scope="col">Change</th><th scope="col" data-from="620">Day range</th><th scope="col" data-from="900">Open</th><th scope="col" data-from="760">Volume</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
    <tbody>{symbols.map((symbol) => {
      const quote = quotes[symbol], { price, place } = shownPrice(symbol, quote, closes[symbol], pending), move = formatQuoteMove(quote?.dp);
      const place100 = quote?.h && quote?.l && quote.h > quote.l ? Math.max(0, Math.min(100, ((quote.c - quote.l) / (quote.h - quote.l)) * 100)) : null;
      return <tr key={symbol} data-focus={symbol === focus || undefined}>
        <SymbolCell symbol={symbol} name={quote?.name} onFocus={onFocus} />
        <td>{price}<small>{place}</small></td><td><span className={`desk-${move.tone}`}>{move.label}</span></td>
        <td data-from="620">{place100 === null ? '—' : <span className="desk-range" title={`${place100.toFixed(0)}% of the way from the low to the high`}><small>{priceText(quote!.l)}</small><i><b style={{ left: `${place100}%` }} /></i><small>{priceText(quote!.h)}</small></span>}</td>
        <td data-from="900">{quote?.o ? priceText(quote.o) : '—'}</td><td data-from="760">{quote?.v ? compactNumber(quote.v) : '—'}</td>
        <td><span className="desk-board-actions">{onOpen && <button type="button" className="desk-chart-icon" aria-label={`Open the ${symbol} page`} title={`Open the ${symbol} page`} onClick={() => onOpen(symbol)}><ArrowUpRight strokeWidth={1.5} aria-hidden="true" /></button>}
          <button type="button" className="desk-chart-icon" aria-label={`Remove ${symbol} from the strip`} title="Remove" onClick={() => onRemove(symbol)}><Trash2 strokeWidth={1.5} aria-hidden="true" /></button></span></td>
      </tr>;
    })}</tbody></table></section>;
});

/** Daily source bars, with comparisons based only on the prior available sessions. */
export const FlowBoard = memo(function FlowBoard({ symbols, quotes, flows, focus, loading, error, onFocus }: { symbols: string[]; quotes: Record<string, Quote>; flows: Record<string, MarketFlowSnapshot>; focus: string; loading: boolean; error: string | null; onFocus(symbol: string): void }) {
  const rows = useMemo(() => symbols.map(symbol => ({ symbol, latest: flows[symbol] ? marketFlowForEvidence(flows[symbol]).latest : undefined })), [symbols, flows]);
  const anyShort = rows.some(({ latest }) => latest?.shortVolumeRatioPct !== undefined);
  return <>
    {error && <p className="desk-note" role="alert">{error}</p>}
    <div className="ge-card desk-board"><table>
      <thead><tr><th scope="col">Instrument</th><th scope="col">Session</th><th scope="col">Close</th><th scope="col">Volume</th><th scope="col" data-from="620">Volume vs prior sessions</th>{anyShort && <th scope="col" data-from="900">FINRA short-sale volume</th>}</tr></thead>
      <tbody>{rows.map(({ symbol, latest }) => { return <tr key={symbol} data-focus={symbol === focus || undefined}>
        <SymbolCell symbol={symbol} name={quotes[symbol]?.name} onFocus={onFocus} />
        <td>{latest?.date || (loading ? 'Reading' : '—')}</td><td>{latest ? priceText(latest.close) : '—'}</td>
        <td>{latest ? compactFlowNumber(latest.volume) : '—'}</td>
        <td data-from="620">{latest?.volumeVsAverage === undefined ? '—' : `${latest.volumeVsAverage.toFixed(2)}× (${latest.volumeBaselineSessions})`}</td>
        {anyShort && <td data-from="900">{latest?.shortVolumeRatioPct === undefined ? '—' : `${latest.shortVolumeRatioPct.toFixed(1)}% of reported volume`}</td>}
      </tr>; })}</tbody></table></div>
    <p className="desk-note">Volume compares the latest daily bar with up to 20 prior available sessions. FINRA short-sale volume is not short interest or consolidated market volume. Daily bars do not identify who traded.</p>
  </>;
});

export interface MemoryInsight { id: string; title: string; summary: string; type: string; review: string }
/** What Memory holds about the instrument: a words-only search, so opening this runs no model. */
export function MemoryRecords({ symbol, records, loading, onOpen, onMap, onAsk, mapDisabled, mapStatus }: { symbol: string; records: MemoryInsight[]; loading: boolean; onOpen(id: string): void; onMap(): void; onAsk(): void; mapDisabled?:boolean; mapStatus?:string }) {
  if (loading) return <LoadingSkeleton label="Reading your Memory" count={3} height={58} />;
  return <>
    {records.length ? <ul className="ge-card ge-rows" aria-label={`Records about ${symbol}`}>{records.map((record) => <li key={record.id} className="ge-row desk-row-open" data-plain><div className="ge-row-text"><strong><button type="button" onClick={() => onOpen(record.id)}>{record.title}</button></strong>{record.summary && <p>{record.summary}</p>}<small>{record.type} · {record.review}</small></div></li>)}</ul>
      : <p className="desk-note">Nothing about {symbol} is in your Memory yet.</p>}
    <div className="desk-actions"><button type="button" className="ge-btn" disabled={mapDisabled} onClick={onMap}>Open selection in Neural Map</button>{records.length > 0 && <button type="button" className="ge-btn" onClick={onAsk}>Ask about these records</button>}</div>
    {mapStatus&&<p className="desk-note" role="status">{mapStatus}</p>}
  </>;
}

const words = (text: string) => text.charAt(0).toUpperCase() + text.slice(1).replace(/-/g, ' ');
/** The state of the loaded instruments in six facts, each with what it is measured from. */
export function MarketFacts({ symbol, pulse, analysis, flow, flowLoading, headlines }: { symbol: string; pulse: ReturnType<typeof computeAlcoPulse>; analysis?: MarketAnalysisSnapshot; flow?: MarketFlowSnapshot; flowLoading: boolean; headlines: number | null }) {
  const latest = flow ? marketFlowForEvidence(flow).latest : undefined;
  const facts: Array<{ label: string; value: ReactNode; note: string; title?: string }> = [
    { label: 'Risk', value: words(pulse.riskRegime), note: pulse.volatilityLabel, title: pulse.regimeRule },
    { label: 'Going up', value: pulse.activeQuotes ? `${pulse.breadthPct}%` : '—', note: `Of ${pulse.activeQuotes} quoted here, not of the whole market` },
    { label: 'Strongest', value: pulse.strongest?.symbol || '—', note: pulse.strongest ? formatQuoteMove(pulse.strongest.quote.dp).label : 'No quote yet' },
    { label: 'Weakest', value: pulse.weakest?.symbol || '—', note: pulse.weakest ? formatQuoteMove(pulse.weakest.quote.dp).label : 'No quote yet' },
    { label: `Analysts on ${symbol}`, value: analysis ? consensusLabel(analysis) : '—', note: analysis?.priceTargets.mean ? `Mean target ${compactAnalysisNumber(analysis.priceTargets.mean)}` : 'No target here' },
    { label: `Volume, ${symbol}`, value: latest ? compactFlowNumber(latest.volume) : '—', note: latest ? `Daily bar · ${latest.date}` : flowLoading ? 'Reading' : 'No daily volume' },
  ];
  return <><dl className="desk-facts">{facts.map((fact) => <div key={fact.label} className="ge-card" title={fact.title}><dt>{fact.label}</dt><dd>{fact.value}</dd><dd>{fact.note}</dd></div>)}</dl>
    <p className="desk-note">{pulse.regimeRule}{headlines === null ? '' : ` ${headlines} ${headlines === 1 ? 'headline' : 'headlines'} about ${symbol} this week.`}</p></>;
}
