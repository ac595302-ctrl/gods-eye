import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { lazy } from '../../../../platform/lazyView';
import { useAppStore } from '../../../../store/useAppStore';
import { searchMemory } from '../../../unified-memory/ui/search/useUnifiedMemorySearch';
import { getCompanyNews, getIssuerNews, getMarketAnalyses, getMarketFlow, getMarketFlows, mergeIssuerNews, type NewsArticle } from '../lib/api';
import { drawnChartSource } from '../../shared/marketSnapshotIdentity';
import type { ChartSnapshot } from '../lib/chartSnapshot';
import type { StockMemoryReceipt } from '../lib/useStockMemory';
import { useStockGraphTrace } from '../lib/useStockGraphTrace';
import { useDailyCloses } from '../lib/dailyCloses';
import { describeAlert, type DeskAction } from '../lib/deskLine';
import type { MarketAnalysisSnapshot } from '../lib/marketAnalysis';
import { marketFlowForEvidence, type MarketFlowSnapshot } from '../lib/marketFlow';
import { computeAlcoPulse } from '../lib/marketIntelligence';
import { priceText } from '../lib/marketNumbers';
import { marketResearchRequest, type MarketResearchRequest } from '../lib/marketResearchRequest';
import { createMarketRule } from '../lib/marketRules';
import { useOfficialMacro } from '../lib/officialMacro';
import { buildOrderFlowMicrostructureSnapshot } from '../lib/orderFlowMicrostructure';
import { whenIdle } from '../lib/whenIdle';
import { sendToWorkflow } from '../../../automation/runtime/flowEntry';
import { NewsBrief } from './NewsBrief';
import { DeskMenu } from './DeskMenu';
import { useQuoteMap } from './LiquidMarketWidgets';
import { MarketRulesPanel } from './MarketRulesPanel';
import { OrderFlowMicrostructurePanel } from './OrderFlowMicrostructurePanel';
import { DeskComposer, type DeskSight } from './terminal/DeskComposer';
import { InstrumentHead } from './terminal/InstrumentHead';
import { FlowBoard, MarketFacts, MemoryRecords, QuoteBoard, TerminalTabs, TERMINAL_TABS, type MemoryInsight, type TerminalTab } from './terminal/TerminalTools';
import { TickerStrip } from './terminal/TickerStrip';
import { WhyItMoved } from './terminal/WhyItMoved';
import './terminal/terminal.css';

const ChartDesk = lazy(() => import('./ChartDesk'));

interface TerminalViewProps {
  onResearch(request: MarketResearchRequest): void;
  onContext?(request: MarketResearchRequest, receiptSource?:string): void;
  onSelectAsset?(symbol: string): void;
  onSendToStrategies?(symbols: string[]): void;
  /** Linked workspace: the symbol this desk's link colour holds (null when unlinked), and where focus is reported. */
  linkedSymbol?: string | null;
  onFocusSymbol?(symbol: string): void;
  graphReceipt?: StockMemoryReceipt;
}

/** The strip's instruments. The key is older than this view and automations read it: a list of `{ id, symbol }`. */
const DECK_KEY = 'alco_terminal_widgets', TAB_KEY = 'alco_terminal_tab', SIGHT_KEY = 'alco_terminal_sight';
interface DeckItem { id: string; symbol: string }
const FIRST_DECK: DeckItem[] = ['SPY', 'QQQ', 'IWM', 'NVDA'].map((symbol) => ({ id: `${symbol.toLowerCase()}-core`, symbol }));
function readDeck(): DeckItem[] {
  try {
    const kept = JSON.parse(localStorage.getItem(DECK_KEY) || '[]'), seen = new Set<string>();
    const items = (Array.isArray(kept) ? kept : []).flatMap((item): DeckItem[] => { const symbol = String(item?.symbol || '').trim().toUpperCase(); if (!symbol || seen.has(symbol)) return []; seen.add(symbol); return [{ id: typeof item.id === 'string' ? item.id : crypto.randomUUID(), symbol }]; });
    return items.length ? items : FIRST_DECK;
  } catch { return FIRST_DECK; }
}
const readTab = (): TerminalTab => { try { const kept = localStorage.getItem(TAB_KEY); return TERMINAL_TABS.some((item) => item.id === kept) ? kept as TerminalTab : 'quotes'; } catch { return 'quotes'; } };
const ALL_SIGHT: DeskSight = { chart: true, drawings: false, news: true, strip: true };
const readSight = (): DeskSight => { try { const kept = JSON.parse(localStorage.getItem(SIGHT_KEY) || '{}'); return Object.fromEntries(Object.keys(ALL_SIGHT).map((key) => [key, key!=='drawings' && kept[key] !== false])) as unknown as DeskSight; } catch { return ALL_SIGHT; } };
/** One empty list: a new one at each drawing would tell the desk something new each time, and both would draw without end. */
const NO_NEWS: NewsArticle[] = [];
const keep = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* this visit keeps it */ } };

/** The Terminal (approved drawing, 20 Dec 2026): the strip of instruments, the chart with its tools, why it moved, and one
 * line for commands and questions. Everything else the Terminal knows is in the tabs under them, one part at a time. */
export function TerminalView({ onSelectAsset, onSendToStrategies, onContext, onResearch, linkedSymbol, onFocusSymbol, graphReceipt }: TerminalViewProps) {
  const openWindow = useAppStore((state) => state.openWindow);
  const [deck, setDeck] = useState(readDeck), [focus, setFocus] = useState(() => linkedSymbol || readDeck()[0].symbol);
  // The operator chose a focus: report it so a linked desk can lead its group. A linked symbol arriving, or the mount
  // focus, is never reported back (a mirror effect looped two desks without end, 24 Nov 2026).
  const choose = useCallback((symbol: string) => { setFocus(symbol); onFocusSymbol?.(symbol); }, [onFocusSymbol]);
  useEffect(() => { if (linkedSymbol) setFocus(linkedSymbol); }, [linkedSymbol]);
  useEffect(() => keep(DECK_KEY, JSON.stringify(deck)), [deck]);
  const add = useCallback((added: string[]) => {
    setDeck((current) => [...current, ...added.filter((symbol) => !current.some((item) => item.symbol === symbol)).map((symbol) => ({ id: crypto.randomUUID(), symbol }))]);
    choose(added[added.length - 1]);
  }, [choose]);
  const remove = useCallback((removed: string[]) => {
    const next = deck.filter((item) => !removed.includes(item.symbol));
    setDeck(next.length ? next : FIRST_DECK);
    setFocus((current) => removed.includes(current) ? (next[0] || FIRST_DECK[0]).symbol : current);
  }, [deck]);
  // The strip plus the focus, so an instrument that arrives from a link is quoted and shown without joining the strip.
  const symbols = useMemo(() => [...new Set([...deck.map((item) => item.symbol), focus])], [deck, focus]), symbolKey = symbols.join('|');
  const { quotes, loading: quotesLoading } = useQuoteMap(symbols, 60_000), closes = useDailyCloses(symbols), macro = useOfficialMacro();
  const pulse = useMemo(() => computeAlcoPulse(quotes, symbols, macro), [quotes, symbols, macro]);

  const [tab, setTab] = useState(readTab), [news, setNews] = useState<Record<string, NewsArticle[]>>({}), [flows, setFlows] = useState<Record<string, MarketFlowSnapshot>>({}), [analyses, setAnalyses] = useState<Record<string, MarketAnalysisSnapshot>>({});
  const [flowLoading, setFlowLoading] = useState(false), [flowError, setFlowError] = useState<string | null>(null), [records, setRecords] = useState<{ symbol: string; items: MemoryInsight[] } | null>(null);
  const openTab = (next: TerminalTab) => { setTab(next); keep(TAB_KEY, next); };
  const focusName = quotes[focus]?.name || '';
  // Reports, flow and ratings of the instrument in focus are read when the screen is at rest; each is kept for the visit.
  useEffect(() => {
    if (quotesLoading || news[focus]) return;
    const owner = new AbortController(), day = (shift: number) => new Date(Date.now() - shift * 86_400_000).toISOString().slice(0, 10);
    const idle = whenIdle(() => void Promise.all([getIssuerNews(focus, focusName, owner.signal).catch(() => []), getCompanyNews(focus, day(7), day(0), owner.signal).catch(() => [])])
      .then(([memory, provider]) => { if (!owner.signal.aborted) setNews((current) => ({ ...current, [focus]: mergeIssuerNews(memory, provider) })); }), 1_500);
    return () => { idle(); owner.abort(); };
  }, [focus, focusName, news, quotesLoading]);
  useEffect(() => {
    if (quotesLoading || flows[focus]) return;
    let open = true;
    const idle = whenIdle(() => void getMarketFlow(focus, 18, 'fast').then((snapshot) => { if (open) setFlows((current) => current[focus] ? current : { ...current, [focus]: snapshot }); }).catch(() => undefined), 4_000);
    return () => { open = false; idle(); };
  }, [focus, flows, quotesLoading]);
  useEffect(() => {
    const missing = [focus].filter((symbol) => !analyses[symbol]);
    if (quotesLoading || !missing.length) return;
    let open = true;
    const idle = whenIdle(() => void getMarketAnalyses(missing).then((snapshots) => { if (open) setAnalyses((current) => ({ ...current, ...snapshots })); }).catch(() => undefined), tab === 'market' ? 0 : 4_000);
    return () => { open = false; idle(); };
  }, [focus, analyses, quotesLoading, tab]);
  useEffect(() => {
    if (tab !== 'flow' || quotesLoading) return;
    let open = true;
    setFlowLoading(true); setFlowError(null);
    void Promise.allSettled([getMarketFlows(symbols.slice(0, 10), 18, 'fast').then((data) => { if (open) setFlows((current) => ({ ...current, ...data })); }), getMarketFlow(focus, 35, 'full')])
      .then(([, full]) => { if (!open) return; if (full.status === 'fulfilled') setFlows((current) => ({ ...current, [focus]: full.value })); else setFlowError(`The order flow of ${focus} could not be read. ${full.reason instanceof Error ? full.reason.message : ''}`.trim()); setFlowLoading(false); });
    return () => { open = false; };
  }, [tab, focus, quotesLoading, symbolKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Words only: opening the Memory tab runs no model.
  useEffect(() => {
    if (tab !== 'memory') return;
    const owner = new AbortController(), timer = window.setTimeout(() => owner.abort(), 8_000);
    let open = true;
    setRecords(null);
    searchMemory(focus, undefined, 8, owner.signal, 'keyword').then(({ hits }) => hits.slice(0, 8).map(({ object }): MemoryInsight => ({ id: object.id, title: object.displayLabel || 'Memory record', summary: String(object.description || '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s/)[0] || '',
      type: String(object.subtype || object.kind || 'record').replace(/_/g, ' '), review: String(object.reviewStatus || 'unreviewed').replace(/_/g, ' ') }))).catch(() => [] as MemoryInsight[]).then((items) => { if (open) setRecords({ symbol: focus, items }); }).finally(() => window.clearTimeout(timer));
    return () => { open = false; window.clearTimeout(timer); owner.abort(); };
  }, [tab, focus]);

  const [snapshot, setSnapshot] = useState<ChartSnapshot | null>(null), [sight, setSight] = useState(readSight), [message, setMessage] = useState(''), [command, setCommand] = useState<{ nonce: number; compare?: string[] | null; level?: number } | null>(null);
  const changeSight = (next: DeskSight) => { setSight(next); keep(SIGHT_KEY, JSON.stringify({...next,drawings:false})); };
  useEffect(()=>{setSight(prev=>prev.drawings?{...prev,drawings:false}:prev);},[focus]);
  const chart = snapshot?.symbol === focus ? snapshot : null, focusNews = news[focus] || NO_NEWS, headlines = useMemo(() => focusNews.filter((item) => item.datetime > 0).slice(0, 4).map((item) => ({ title: item.headline, source: item.source, published: new Date(item.datetime * 1000).toISOString(), url: item.url })), [focusNews]);
  const graphTrace=useStockGraphTrace(graphReceipt,focus,sight.chart?chart?.sourceRead:undefined,sight.chart);
  /** What goes with a question: only what the operator left switched on, as it is on screen now. */
  const request = useCallback((title: string, question: string,explicit=false) => {
    const { operatorDrawings, sourceRead: _read, ...bars } = chart || { operatorDrawings: [] as ChartSnapshot['operatorDrawings'],sourceRead:undefined };
    const drawingKey=explicit && sight.drawings && operatorDrawings.length ? crypto.randomUUID().replaceAll('-','').slice(0,16) : undefined;
    return marketResearchRequest(title, question, { focus, quote: quotes[focus] || null, ...(sight.chart && chart ? { chart: bars } : {}), ...(drawingKey ? { operatorDrawings } : {}), ...(sight.news && headlines.length ? { headlines } : {}),
      ...(sight.strip ? { otherInstruments: symbols.filter((symbol) => symbol !== focus).slice(0, 7).map((symbol) => ({ symbol, price: quotes[symbol]?.c ?? null, changePercent: quotes[symbol]?.dp ?? null })) } : {}), dailyActivityLoaded: Boolean(flows[focus]?.latest) }, sight.strip ? [focus, ...symbols] : [focus],{drawingKey});
  }, [focus, quotes, chart, sight, headlines, symbols, flows]);
  const current = useMemo(() => request(`Market terminal · ${focus}`, 'Review this terminal view with current public evidence. Check source dates and distinguish daily volume from actual order-book observations. Give observations, what is uncertain, and what to check next.'), [request, focus]);
  // Compute once for the loaded series, off the chart paint path. The
  // reference goes to local Memory only and cannot enter a model prompt.
  const read=sight.chart?chart?.sourceRead:undefined;
  const [bound,setBound]=useState<{read:NonNullable<typeof read>;source?:string}>();
  useEffect(()=>{
    if(!read){setBound(undefined);return;}
    let active=true;
    void drawnChartSource(read.endpoint,read.data).then(source=>{if(active)setBound({read,source});})
      .catch(()=>{if(active)setBound({read});});
    return ()=>{active=false;};
  },[read]);
  useEffect(() => {
    if(!read||bound?.read===read)onContext?.(current,read?bound?.source:undefined);
  }, [current,read,bound,onContext]);
  const ask = useCallback((question: string) => {
    if (sight.drawings && !chart?.operatorDrawings.length) {setMessage('Wait for the chart drawings or turn off drawings to ask without them.');return;}
    try {
      onResearch({ ...request(`Terminal · ${focus}`,question,true), send:true });
      if (sight.drawings) setSight(prev=>({...prev,drawings:false}));
    } catch {setMessage('Choose fewer chart details to fit the question.');}
  },[onResearch,request,focus,sight.drawings,chart]);

  const run = async (actions: DeskAction[]) => {
    const done: string[] = [];
    for (const action of actions) {
      if (action.type === 'add') { add(action.symbols); done.push(`${action.symbols.join(', ')} ${action.symbols.length === 1 ? 'is' : 'are'} on the strip.`); }
      else if (action.type === 'remove') { const known = action.symbols.filter((symbol) => deck.some((item) => item.symbol === symbol)); if (known.length) remove(known); done.push(known.length ? `${known.join(', ')} removed from the strip.` : 'That instrument is not on the strip.'); }
      else if (action.type === 'focus') choose(action.symbol);
      else if (action.type === 'compare') { setCommand({ nonce: Date.now(), compare: action.symbols }); done.push(`Compared with ${action.symbols.join(', ')}, in percent from the first shared day.`); }
      else if (action.type === 'compare-off') setCommand({ nonce: Date.now(), compare: null });
      else if (action.type === 'level') { setCommand({ nonce: Date.now(), level: action.price }); done.push(`A line is on the chart at ${priceText(action.price)}.`); }
      else if (action.type === 'alert') {
        try { await createMarketRule(action.draft); done.push(`Alert set: ${describeAlert(action.draft)}.`); } catch (error) { done.push(error instanceof Error ? error.message : 'The alert could not be saved.'); }
      }
    }
    // A new string each time, so the same command says so again.
    setMessage(done.join(' '));
  };

  const flow = flows[focus];
  const orderFlow = useMemo(() => buildOrderFlowMicrostructureSnapshot({ symbol: focus, flow, quote: quotes[focus] }), [focus, flow, quotes]);
  const handoff = { source: 'Stock Desk Terminal', focusSymbol: focus, symbols, quotes, pulse,
    flows: Object.fromEntries(Object.entries(flows).map(([symbol, value]) => [symbol, marketFlowForEvidence(value)])), analyses };
  const places: Array<{ title: string; text: string; go(): void }> = [
    { title: 'Strategies', text: 'Test a rule on these instruments', go: () => onSendToStrategies?.(symbols) },
    { title: 'Tactical Tools', text: 'Use these instruments in a workflow', go: () => void sendToWorkflow({ from: 'stocks', symbols }) },
    { title: 'News', text: 'Global Feed, with these instruments', go: () => openWindow('global-feed', 'Global Feed', handoff) },
    { title: 'Analytics', text: 'Quotes and daily volume as data', go: () => openWindow('analytics', 'Analytics', handoff) },
    { title: 'Dossier', text: `A file on ${focus}: quotes, volume, ratings, news`, go: () => openWindow('dossier', 'Dossier', { ...handoff, news: focusNews }) },
  ];
  const notes: Record<keyof DeskSight, string> = {
    chart: chart ? `${chart.range}, ${chart.indicators.length ? chart.indicators.map((item) => item.name).join(', ') : 'no indicators'}` : 'The chart is still loading', drawings: chart?.operatorDrawings.length ? `${chart.operatorDrawings.length} on ${focus}` : `None on ${focus}`,
    news: headlines.length ? `The newest ${headlines.length} on ${focus}` : 'None loaded', strip: `${Math.max(0, symbols.length - 1)} prices and day moves`,
  };
  return <div className="desk-terminal">
    <h1 className="sr-only">Market terminal</h1>
    <TickerStrip symbols={symbols} quotes={quotes} closes={closes} focus={focus} pending={quotesLoading} onFocus={choose} onAdd={(symbol) => add([symbol])} />
    <div className="desk-terminal-main">
      <div className="desk-terminal-side" data-side="chart">
        <section className="ge-card desk-chart-card" aria-label={`${focus} chart`}>
          <InstrumentHead symbol={focus} quote={quotes[focus]} closes={closes[focus]} pending={quotesLoading} />
          <div className="desk-chart-stage"><Suspense fallback={<div className="desk-chart-wait" role="status">Loading the chart…</div>}><ChartDesk symbol={focus} symbols={symbols} onSymbol={choose} onSnapshot={setSnapshot} command={command} /></Suspense></div>
        </section>
        <DeskComposer focus={focus} sight={sight} onSight={changeSight} sightNotes={notes} message={message} onCommands={(actions) => { setMessage(''); void run(actions); }} onAsk={ask} />
      </div>
      <div className="desk-terminal-side" data-side="facts">
        <WhyItMoved symbol={focus} closes={closes[focus]} headlines={focusNews} />
        <MarketRulesPanel migrateLegacy startSymbol={focus} startPrice={quotes[focus]?.c} />
      </div>
    </div>
    <TerminalTabs tab={tab} onTab={openTab} end={<div className="desk-tools-end">{onSelectAsset && <button type="button" className="ge-btn ge-btn-small" onClick={() => onSelectAsset(focus)}>Open the {focus} page</button>}
      <DeskMenu label="Send to another place" className="ge-btn ge-btn-small" text="Send to">{(close) => places.map((place) => <button key={place.title} type="button" className="desk-chart-choice" onClick={() => { close(); place.go(); }}><span>{place.title}<small>{place.text}</small></span></button>)}</DeskMenu></div>}>
      {tab === 'quotes' ? <QuoteBoard symbols={symbols} quotes={quotes} closes={closes} focus={focus} pending={quotesLoading} onFocus={choose} onRemove={(symbol) => remove([symbol])} onOpen={onSelectAsset} />
        : tab === 'flow' ? <><FlowBoard symbols={symbols} quotes={quotes} flows={flows} focus={focus} loading={flowLoading} error={flowError} onFocus={choose} /><OrderFlowMicrostructurePanel snapshot={orderFlow} flow={flow} symbol={focus} /></>
        : tab === 'news' ? <NewsBrief symbol={focus} name={focusName} news={focusNews} onResearch={onResearch} />
        : tab === 'memory' ? <MemoryRecords symbol={focus} records={records?.symbol === focus ? records.items : []} loading={records?.symbol !== focus} onOpen={(id) => openWindow('files', 'Unified Files', { objectId: id })}
          onMap={() => void graphTrace.open()} mapDisabled={graphTrace.disabled} mapStatus={graphTrace.status}
          onAsk={() => onResearch(marketResearchRequest(`Memory on ${focus}`, `What do these Memory records say about ${focus}, and what is missing or out of date? Open the records before you rely on them.`, { focus, records: (records?.items || []).map(({ id, title, summary, review }) => ({ id, title, summary: summary.slice(0, 400), review })) }, [focus]))} />
        : <MarketFacts symbol={focus} pulse={pulse} analysis={analyses[focus]} flow={flow} flowLoading={flowLoading} headlines={news[focus] ? focusNews.length : null} />}
    </TerminalTabs>
  </div>;
}
