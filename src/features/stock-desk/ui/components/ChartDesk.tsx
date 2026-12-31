import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Check, ChevronDown, Minus, MoveDiagonal, Square, StickyNote, Trash2, Undo2, X } from 'lucide-react';
import type { InvestigationMarketContext } from '../../../../shared/investigationContext';
import { useCloseOnOutside } from '../../../../shared/ui/closeOnOutside';
import { describeDrawing, DRAWING_LABEL, type DrawingKind } from '../../shared/chartDrawings';
import type { IndicatorReading } from '../lib/chartIndicatorLayer';
import { AVERAGE_CHOICES, BOLLINGER_PERIOD, CHART_RANGES, indicatorCount, MACD_PERIODS, readChartSetup, RSI_PERIOD, validPeriod, writeChartSetup, type ChartRange, type ChartSetup } from '../lib/chartSetup';
import type { ChartSnapshot } from '../lib/chartSnapshot';
import { useChartDrawings } from '../lib/useChartDrawings';
import { ChartPane } from './ChartPane';
import type { ComparedLine } from './MarketChart';
import { DeskMenu } from './DeskMenu';
import { Search } from './Search';
import '../deskCharts.css';

const RANGE_NAME: Record<ChartRange, string> = { '1D': 'One day, five-minute bars', '1M': 'One month', '6M': 'Six months', YTD: 'Since 1 January', '1Y': 'One year', '5Y': 'Five years' };
const TOOLS: Array<{ kind: DrawingKind; icon: ReactNode; hint: string }> = [
  { kind: 'trend', icon: <MoveDiagonal strokeWidth={1.5} aria-hidden="true" />, hint: 'Press where the line starts and drag to its end.' },
  { kind: 'level', icon: <Minus strokeWidth={1.5} aria-hidden="true" />, hint: 'Press the price for the level.' },
  { kind: 'fib', icon: <span className="desk-chart-fib" aria-hidden="true"><i /><i /><i /><i /></span>, hint: 'Press the start of the move and drag to its end.' },
  { kind: 'box', icon: <Square strokeWidth={1.5} aria-hidden="true" />, hint: 'Press one corner and drag to the other.' },
  { kind: 'note', icon: <StickyNote strokeWidth={1.5} aria-hidden="true" />, hint: 'Press where the note goes, then write it.' },
];

function Choice({ checked, onChange, children, text }: { checked: boolean; onChange(next: boolean): void; children: ReactNode; text?: string }) {
  return <button type="button" role="menuitemcheckbox" aria-checked={checked} className="desk-chart-choice" onClick={() => onChange(!checked)}><span className="desk-chart-check" aria-hidden="true">{checked && <Check strokeWidth={2} />}</span><span>{children}{text && <small>{text}</small>}</span></button>;
}

/** Which indicators the desk draws. Averages take any length from 2 to 400. */
function IndicatorMenu({ setup, change }: { setup: ChartSetup; change(next: Partial<ChartSetup>): void }) {
  const [length, setLength] = useState(''), [kind, setKind] = useState<'simple' | 'exponential'>('simple'), period = Number(length);
  const lengths = (own: number[]) => [...new Set([...AVERAGE_CHOICES, ...own])].sort((a, b) => a - b);
  const toggle = (name: 'simple' | 'exponential', value: number) => change({ [name]: setup[name].includes(value) ? setup[name].filter((item) => item !== value) : [...setup[name], value].slice(-5).sort((a, b) => a - b) });
  const add = (event: FormEvent) => { event.preventDefault(); if (!validPeriod(period)) return; if (!setup[kind].includes(period)) toggle(kind, period); setLength(''); };
  return <>
    {(['simple', 'exponential'] as const).map((name) => <div key={name} className="desk-chart-group" role="group" aria-label={name === 'simple' ? 'Simple average' : 'Exponential average'}><strong>{name === 'simple' ? 'Average' : 'Exponential average'}</strong>
      <div>{lengths(setup[name]).map((value) => <button key={value} type="button" className="desk-chart-length" aria-pressed={setup[name].includes(value)} aria-label={`${value}-day ${name === 'simple' ? 'average' : 'exponential average'}`} onClick={() => toggle(name, value)}>{value}</button>)}</div></div>)}
    <form className="desk-chart-own" onSubmit={add}><label>Another length<span className="ge-field"><input inputMode="numeric" value={length} onChange={(event) => setLength(event.target.value.replace(/\D/g, '').slice(0, 3))} placeholder="34" /></span></label>
      <div role="group" aria-label="Kind of average">{(['simple', 'exponential'] as const).map((name) => <button key={name} type="button" className="desk-chart-length" aria-pressed={kind === name} onClick={() => setKind(name)}>{name === 'simple' ? 'Simple' : 'Exponential'}</button>)}</div>
      <button type="submit" className="ge-btn ge-btn-small" disabled={!validPeriod(period)}>Add</button></form>
    <div role="group" aria-label="Other indicators">
      <Choice checked={setup.bollinger} onChange={(bollinger) => change({ bollinger })} text={`${BOLLINGER_PERIOD} bars, two deviations each side`}>Bollinger bands</Choice>
      <Choice checked={setup.vwap} onChange={(vwap) => change({ vwap })} text="On 1D, when the source has volume">Volume-weighted price</Choice>
      <Choice checked={setup.rsi} onChange={(rsi) => change({ rsi })} text={`${RSI_PERIOD} bars, from 0 to 100`}>RSI</Choice>
      <Choice checked={setup.macd} onChange={(macd) => change({ macd })} text={`${MACD_PERIODS[0]} and ${MACD_PERIODS[1]} bars, signal ${MACD_PERIODS[2]}`}>MACD</Choice>
      <Choice checked={setup.events} onChange={(events) => change({ events })} text="Earnings, filings and articles from Memory">Company events</Choice>
    </div>
  </>;
}

export interface ChartDeskProps {
  symbol: string;
  /** Symbols offered for a comparison and for the other charts, in their order on the desk. */
  symbols?: readonly string[];
  onSymbol?(symbol: string): void;
  initialTimeRange?: InvestigationMarketContext['timeRange'];
  onCoverage?(symbol: string, observed: boolean): void;
  onSnapshot?(snapshot: ChartSnapshot | null): void;
  /** A command from the desk's command line. */
  command?: { nonce: number; compare?: string[] | null; level?: number } | null;
}
/** The desk's price chart with its tools: one range for every chart, indicators, drawings, a comparison and up to four
 * charts side by side. Everything is calculated here from the bars the chart shows; nothing starts a model. */
export default function ChartDesk({ symbol, symbols = [], onSymbol, initialTimeRange, onCoverage, onSnapshot, command }: ChartDeskProps) {
  const [setup, setSetup] = useState(readChartSetup), [pinned, setPinned] = useState(initialTimeRange), [compare, setCompare] = useState<string[]>([]);
  const [drawing, setDrawing] = useState(false), [tool, setTool] = useState<DrawingKind | null>(null), [selected, setSelected] = useState<string | null>(null);
  const [readings, setReadings] = useState<IndicatorReading[]>([]), [compared, setCompared] = useState<ComparedLine[]>([]), [others, setOthers] = useState<string[]>([]);
  const store = useChartDrawings(), root = useRef<HTMLElement>(null);
  useEffect(() => setPinned(initialTimeRange), [initialTimeRange?.start, initialTimeRange?.end]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = useCallback((next: Partial<ChartSetup>) => setSetup((current) => { const merged = { ...current, ...next }; writeChartSetup(merged); return merged; }), []);
  const addCompare = useCallback((value: string) => setCompare((current) => current.includes(value) ? current : [...current, value].slice(-3)), []);
  useEffect(() => { setSelected(null); setTool(null); setCompare((current) => current.filter((item) => item !== symbol)); }, [symbol]);

  const storeRef = useRef(store); storeRef.current = store;
  useEffect(() => {
    if (!command) return;
    if (command.compare === null) setCompare([]); else if (command.compare?.length) { command.compare.filter((item) => item !== symbol).forEach(addCompare); setSetup((current) => current.range === '1D' ? { ...current, range: '1M' } : current); }
    if (command.level) storeRef.current.add({ id: crypto.randomUUID(), symbol, kind: 'level', points: [{ time: Math.floor(Date.now() / 1000), price: command.level }], createdAt: new Date().toISOString() });
  }, [command?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // The other charts: the operator's own choices first, then the desk's next symbols.
  const shown = useMemo(() => {
    const pool = [...others, ...symbols, 'SPY', 'QQQ', 'DIA', 'IWM'], list = [symbol];
    for (const value of pool) if (list.length < setup.charts && !list.includes(value)) list.push(value);
    return list;
  }, [symbol, symbols, others, setup.charts]);
  const replace = (index: number, value: string) => { if (index === 0) { onSymbol?.(value); return; } const next = shown.slice(1); next[index - 1] = value; setOthers([...new Set(next)]); };
  const mine = store.drawings.filter((item) => item.symbol === symbol), chosen = store.drawings.find((item) => item.id === selected), hint = TOOLS.find((item) => item.kind === tool)?.hint;
  const removeChosen = () => { if (chosen) { store.remove(chosen.id); setSelected(null); } };
  const single = shown.length === 1;

  return <section ref={root} className="desk-chart" data-charts={shown.length} aria-label={`${symbol} chart and tools`} onKeyDown={(event) => {
    const typing = (event.target as HTMLElement).matches('input,textarea');
    if (event.key === 'Escape' && (tool || selected)) { event.stopPropagation(); setTool(null); setSelected(null); }
    if (!typing && chosen && (event.key === 'Delete' || event.key === 'Backspace')) { event.preventDefault(); removeChosen(); }
  }} tabIndex={-1}>
    <div className="desk-chart-tools">
      <div role="group" aria-label="Chart range">{pinned && <span className="desk-chart-pinned">Pinned dates</span>}
        {CHART_RANGES.map((value) => <button key={value} type="button" className="desk-chart-tool" aria-pressed={!pinned && setup.range === value} title={RANGE_NAME[value]} onClick={() => { setPinned(undefined); change({ range: value }); }}>{value}</button>)}</div>
      <div role="group" aria-label="Chart tools">
        <DeskMenu label="Indicators" text={indicatorCount(setup) ? `Indicators ${indicatorCount(setup)}` : 'Indicators'} active={indicatorCount(setup) > 0}>{() => <IndicatorMenu setup={setup} change={change} />}</DeskMenu>
        <button type="button" className="desk-chart-tool" aria-pressed={drawing} onClick={() => { setDrawing((value) => !value); setTool(null); }}>Draw</button>
        <DeskMenu label="Compare" text={compare.length ? `Compare ${compare.length}` : 'Compare'} active={compare.length > 0}>{() => <>
          <p>Each line starts at 0% on the first day that all of them share.</p>
          {compare.length < 3 ? <Search onSelect={addCompare} /> : <p>Three comparisons are the most. Remove one to add another.</p>}
          <div className="desk-chart-group" role="group" aria-label="Quick comparisons"><div>{[...new Set(['SPY', 'QQQ', ...symbols])].filter((item) => item !== symbol && !compare.includes(item)).slice(0, 6).map((item) => <button key={item} type="button" className="desk-chart-length" disabled={compare.length >= 3} onClick={() => addCompare(item)}>{item}</button>)}</div></div>
          {compare.length > 0 && <ul className="desk-chart-list">{compare.map((item) => <li key={item}><span>{item}</span><button type="button" className="desk-chart-icon" aria-label={`Remove ${item} from the comparison`} onClick={() => setCompare((current) => current.filter((value) => value !== item))}><X strokeWidth={1.5} aria-hidden="true" /></button></li>)}</ul>}
        </>}</DeskMenu>
        <DeskMenu label="Number of charts" text={setup.charts === 1 ? 'Charts' : `${setup.charts} charts`} active={setup.charts > 1}>{(close) => <div role="group" aria-label="Number of charts">
          {([[1, 'One chart'], [2, 'Two charts'], [4, 'Four charts']] as const).map(([count, label]) => <button key={count} type="button" role="menuitemradio" aria-checked={setup.charts === count} className="desk-chart-choice" onClick={() => { change({ charts: count }); close(); }}><span className="desk-chart-check" aria-hidden="true">{setup.charts === count && <Check strokeWidth={2} />}</span><span>{label}{count > 1 && <small>The same range and indicators</small>}</span></button>)}
        </div>}</DeskMenu>
      </div>
    </div>
    {(drawing || chosen) && <div className="desk-chart-draw" role="toolbar" aria-label="Drawing tools">
      {drawing && TOOLS.map((item) => <button key={item.kind} type="button" className="desk-chart-tool" aria-pressed={tool === item.kind} onClick={() => { setSelected(null); setTool((current) => current === item.kind ? null : item.kind); }}>{item.icon}{DRAWING_LABEL[item.kind]}</button>)}
      <span className="desk-chart-hint" role="status">{hint || (chosen ? describeDrawing(chosen) : '')}</span>
      {chosen && <button type="button" className="desk-chart-tool" onClick={removeChosen}><Trash2 strokeWidth={1.5} aria-hidden="true" />Remove</button>}
      {store.canUndo && <button type="button" className="desk-chart-tool" onClick={() => { setSelected(null); store.undo(); }}><Undo2 strokeWidth={1.5} aria-hidden="true" />Undo</button>}
      {drawing && mine.length > 0 && <DeskMenu label={`Drawings on ${symbol}`} text={`${mine.length} on ${symbol}`}>{() => <ul className="desk-chart-list">{mine.map((item) => <li key={item.id}><button type="button" onClick={() => setSelected(item.id)}>{describeDrawing(item)}</button><button type="button" className="desk-chart-icon" aria-label={`Remove: ${describeDrawing(item)}`} onClick={() => { store.remove(item.id); if (selected === item.id) setSelected(null); }}><X strokeWidth={1.5} aria-hidden="true" /></button></li>)}</ul>}</DeskMenu>}
    </div>}
    {!single && readings.length > 0 && <ul className="desk-chart-legend" aria-label="Indicators on these charts">{readings.map((item) => <li key={item.id}><i style={{ background: item.colour }} aria-hidden="true" />{item.name}</li>)}{compared.length > 0 && compared.slice(1).map((line) => <li key={line.symbol}><i style={{ background: line.colour }} aria-hidden="true" />{line.symbol}</li>)}</ul>}
    <div className="desk-chart-panes">{shown.map((item, index) => <ChartPane key={`${index}:${item}`} symbol={item} setup={setup} compare={compare} store={store} tool={tool} selected={selected} showLegend={single}
      initialTimeRange={pinned} onToolDone={() => setTool(null)} onSelect={setSelected} onCoverage={index === 0 ? onCoverage : undefined}
      onReadings={index === 0 ? (next, lines) => { setReadings(next); setCompared(lines); } : undefined} onSnapshot={index === 0 ? onSnapshot : undefined}
      title={single ? undefined : <ChartSymbol symbol={item} choices={symbols} onChoose={(value) => replace(index, value)} />} />)}</div>
  </section>;
}
/** In a row of charts, each one names its instrument and takes another. */
function ChartSymbol({ symbol, choices, onChoose }: { symbol: string; choices: readonly string[]; onChoose(symbol: string): void }) {
  const [open, setOpen] = useState(false), root = useRef<HTMLDivElement>(null), close = useCallback(() => setOpen(false), []);
  useCloseOnOutside(root, open, close);
  return <div ref={root} className="desk-chart-menu desk-chart-name"><button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((value) => !value)}>{symbol}<ChevronDown strokeWidth={1.5} aria-hidden="true" /></button>
    {open && <div className="desk-chart-pop" role="dialog" aria-label={`Show another instrument in place of ${symbol}`}><Search onSelect={(value) => { onChoose(value); close(); }} />
      <div className="desk-chart-group"><div>{choices.filter((item) => item !== symbol).slice(0, 8).map((item) => <button key={item} type="button" className="desk-chart-length" onClick={() => { onChoose(item); close(); }}>{item}</button>)}</div></div></div>}</div>;
}
