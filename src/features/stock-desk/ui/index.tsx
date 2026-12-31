import { WATCHLIST_CHANGED } from '../widgets/watchlist';
import { isStockDeskView, type StockDeskView } from './lib/deskViews';
import { DESK_SECTION_EVENT, readDeskPlace, writeDeskPlace } from './lib/deskPlace';
import {ownStockDeskRetention} from './lib/retainMarketReads';
import {useStockMemory} from './lib/useStockMemory';
import {useStockGraphTrace} from './lib/useStockGraphTrace';
import {useAppStore} from '../../../store/useAppStore';
import {useInvestigationLens} from '../../investigations/ui/investigationScopeStore';
import {isMacPlatform} from '../../../platform/studio/ui/StudioMenus';
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { lazy, type LazyView } from '../../../platform/lazyView';
import {marketResearchRequest,type StockDeskResearchContext,type MarketResearchRequest} from './lib/marketResearchRequest';
import { Search, Send } from 'lucide-react';
import { cn } from './lib/utils';
import './stockDesk.css';
import './strategyEquity.css';
import { useStockListMemory } from './lib/stockListsMemory';
import { readSavedStrategies, writeSavedStrategies, SAVED_STRATEGIES_STORAGE_KEY } from './lib/savedStrategiesStorage';
import UniversalHandoffMenu from '../../unified-memory/ui/UniversalHandoffMenuLazy';
import { MemoryControl } from '../../unified-memory/ui/adapter/MemoryAdapterLazy';
import { DeskTools, SavedMark } from './components/DeskTools';
import { linkedSymbolNow, publishLinkedSymbol, useLinkedSymbol, type LinkColour } from './lib/deskLinks';
import { validSavedViews, type AssetSection, type DashboardDetail, type DeskCommand, type SavedDeskView } from './lib/commandRegistry';

const loadDashboard = () => import('./components/Dashboard').then((module) => ({ default: module.Dashboard }));
const loadAssetView = () => import('./components/AssetView').then((module) => ({ default: module.AssetView }));
const loadScreenerView = () => import('./components/ScreenerView').then((module) => ({ default: module.ScreenerView }));
const loadStrategiesView = () => import('./components/StrategyWorkspace').then((module) => ({ default: module.StrategyWorkspace }));
const loadWatchlistView = () => import('./components/WatchlistView').then((module) => ({ default: module.WatchlistView }));
const loadTerminalView = () => import('./components/TerminalView').then((module) => ({ default: module.TerminalView }));
const loadPortfolioView = () => import('./components/PortfolioView').then((module) => ({ default: module.PortfolioView }));

const Dashboard = lazy(loadDashboard);
const AssetView = lazy(loadAssetView);
const ScreenerView = lazy(loadScreenerView);
const StrategiesView = lazy(loadStrategiesView);
const WatchlistView = lazy(loadWatchlistView);
const TerminalView = lazy(loadTerminalView);
const PortfolioView = lazy(loadPortfolioView);
const EarningsCallRoom = lazy(() => import('./components/EarningsCallRoom').then((module) => ({ default: module.EarningsCallRoom })));
// The section that the desk opens on is part of its first picture (platform/lazyView.ts).
if (typeof window !== 'undefined') {
  const asked = new URLSearchParams(window.location.search).get('view'), first = isStockDeskView(asked) ? asked : readDeskPlace()?.view || 'dashboard';
  void ({ dashboard: Dashboard, asset: AssetView, screener: ScreenerView, strategies: StrategiesView, watchlist: WatchlistView, terminal: TerminalView, portfolio: PortfolioView, calls: EarningsCallRoom } as Record<StockDeskView, LazyView | undefined>)[first]?.preload();
}
const CommandPalette = lazy(() => import('./components/CommandPalette').then((module) => ({ default: module.CommandPalette })));

const VIEWS_STORAGE_KEY = 'alco_stock_views';
/** Saved desk views on this device (a cache of the Memory list). */
function readSavedViews(): SavedDeskView[] { try { return validSavedViews(JSON.parse(localStorage.getItem(VIEWS_STORAGE_KEY) || '[]')) || []; } catch { return []; } }
/** Publishes a desk's symbol to its link colour when the symbol itself changes, never when the desk is linked or
 * switches section, so joining a link follows the group instead of moving it. */
function usePublishOnChange(link: LinkColour | null, symbol: string | null) {
  const last = React.useRef(symbol);
  useEffect(() => { const changed = last.current !== symbol; last.current = symbol; if (link && symbol && changed) publishLinkedSymbol(link, symbol); }, [link, symbol]);
}



const stockDeskNavClass = (active:boolean)=>cn('stock-desk-nav-button ge-tab',active&&'is-active');
const DESK_SECTIONS = [['dashboard', 'Overview'], ['terminal', 'Terminal'], ['screener', 'Screener'], ['strategies', 'Strategies'], ['watchlist', 'Watchlist'], ['portfolio', 'Portfolio'], ['calls', 'Calls', 'Earnings calls']] as const satisfies ReadonlyArray<readonly [StockDeskView, string, string?]>;

export interface StockDeskProps {
  embedded?: boolean;
  initialMarketContext?:import('../../../shared/investigationContext').InvestigationMarketContext;
  onResearchContext?(context:StockDeskResearchContext):void;
  onResearch?(request:MarketResearchRequest):void;
  researchSymbol?:string;
}

export default function App({ embedded = false,onResearchContext,onResearch,researchSymbol,initialMarketContext }: StockDeskProps) {
  useEffect(()=>ownStockDeskRetention(),[]);
  const investigationLens=useInvestigationLens();
  const sharedMarket=investigationLens.focus?.symbol?{kind:'market' as const,title:investigationLens.focus.symbol,symbol:investigationLens.focus.symbol,...(investigationLens.focus.observationRange?{timeRange:{basis:'observation' as const,start:investigationLens.focus.observationRange.start+'T00:00:00.000Z',end:investigationLens.focus.observationRange.end+'T23:59:59.999Z'}}:{})}:undefined;
  // The call the earnings calendar opened, if any (24 Nov 2026).
  const [callFocus, setCallFocus] = useState<{ symbol: string; date: string } | null>(null);
  const openCall = useCallback((symbol: string, date: string) => { setCallFocus({ symbol, date }); setCurrentView('calls'); }, []);
  // A link's own view and symbol first, then where this window last was.
  const [place] = useState(() => {
    const params = typeof window === 'undefined' ? new URLSearchParams() : new URLSearchParams(window.location.search);
    const requested = params.get('view'), symbol = params.get('symbol')?.trim().toUpperCase();
    if (isStockDeskView(requested) || symbol) return { view: isStockDeskView(requested) ? requested : 'dashboard' as const, symbol: symbol || undefined, overview: undefined };
    return readDeskPlace();
  });
  const [currentView, setCurrentView] = useState<StockDeskView>(place?.view || 'dashboard');
  useEffect(() => { const turn = (event: Event) => setCurrentView((event as CustomEvent<StockDeskView>).detail); window.addEventListener(DESK_SECTION_EVENT, turn); return () => window.removeEventListener(DESK_SECTION_EVENT, turn); }, []);
  // In a narrow desk the sections are one row that scrolls: the open one is brought into it.
  const sections = useRef<HTMLElement>(null);
  useEffect(() => {
    const row = sections.current, open = row?.querySelector<HTMLElement>('[aria-current="page"]');
    if (row && open && row.scrollWidth > row.clientWidth) row.scrollTo({ left: open.offsetLeft - row.offsetLeft - 24 });
  }, [currentView]);
  const [selectedAsset, setSelectedAsset] = useState<string | null>(place?.symbol || null);
  const [watchlist, setWatchlist] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('alco_watchlist') || 'null');
      return Array.isArray(saved) ? saved : ['AAPL', 'MSFT', 'NVDA', 'TSLA'];
    } catch {
      return ['AAPL', 'MSFT', 'NVDA', 'TSLA'];
    }
  });
  const [overviewSymbol,setOverviewSymbol] = useState(place?.overview||'SPY');
  useEffect(()=>writeDeskPlace({view:currentView,...(selectedAsset?{symbol:selectedAsset}:{}),overview:overviewSymbol}),[currentView,selectedAsset,overviewSymbol]);
  const [toolContext,setToolContext]=useState<{view:StockDeskView;request:MarketResearchRequest;receiptSource?:string}|null>(null);
  const publishContext=useCallback((request:MarketResearchRequest,receiptSource?:string)=>setToolContext({view:currentView,request,receiptSource}),[currentView]);
  const fallbackRequest=useMemo(()=>marketResearchRequest(currentView==='asset'?'Asset research':'Market overview','Investigate this market view with dated sources. Separate measured facts, assumptions and proposals.',{view:currentView,symbol:currentView==='dashboard'?overviewSymbol:selectedAsset||'SPY',watchlist:watchlist.slice(0,8)},[currentView==='dashboard'?overviewSymbol:selectedAsset||'SPY',...watchlist]),[currentView,overviewSymbol,selectedAsset,watchlist]);
  const activeRequest=toolContext?.view===currentView?toolContext.request:fallbackRequest;
  const openWindow=useAppStore(state=>state.openWindow);
  const requestResearch=useCallback((request:MarketResearchRequest)=>{if(onResearch)onResearch({...request,selection:{view:currentView,symbol:activeRequest.symbols[0]||'SPY'}});else if (request.privatePositions || request.drawingKey) openWindow('alco','Stock Desk');else import('../../intel-search/runtime/execution/intelSearchBridge').then(({launchIntelSearchInvestigation})=>launchIntelSearchInvestigation({source:'Stock Desk',scope:'alco',title:request.title,prompt:request.question+'\n'+request.context}));},[onResearch,openWindow,currentView,activeRequest]);
  // The call room keeps each call, its release and its transcript as their own Memory records (24 Nov 2026).
  // The canonical account and holdings lists own private positions. Never
  // promote them into a public market observation or instrument handoff.
  const publicView = currentView !== 'calls' && currentView !== 'portfolio' && !activeRequest.privatePositions && !activeRequest.drawingKey;
  const memory = useStockMemory(currentView,activeRequest,publicView,toolContext?.request===activeRequest?toolContext.receiptSource:undefined);
  const savedTrace=useStockGraphTrace(memory.receipt,activeRequest.symbols[0]||'',undefined,false);
  const [strategyAssets, setStrategyAssets] = useState<string[]>([]);
  // Linked workspace and ⌘K (adaptation plan §3.1): this desk's link colour, the palette, section jumps and saved views.
  const [link, setLink] = useState<LinkColour | null>(null);
  const linkedSymbol = useLinkedSymbol(link);
  const [toolSymbol, setToolSymbol] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [section, setSection] = useState<{ name: AssetSection; nonce: number } | null>(null);
  const [dashboardDetail, setDashboardDetail] = useState<{ name: DashboardDetail; nonce: number } | null>(null);
  const [deskNotice, setDeskNotice] = useState('');
  // A jump belongs to the command that asked for it: leaving its view retires it, so returning never jumps again.
  useEffect(() => { if (currentView !== 'asset') setSection(null); if (currentView !== 'dashboard') setDashboardDetail(null); }, [currentView]);
  useEffect(() => { if (!deskNotice) return; const timer = window.setTimeout(() => setDeskNotice(''), 4000); return () => window.clearTimeout(timer); }, [deskNotice]);
  const [views, setViews] = useState<SavedDeskView[]>(readSavedViews);
  const changeViews = useCallback((next: SavedDeskView[]) => { try { localStorage.setItem(VIEWS_STORAGE_KEY, JSON.stringify(next)); } catch { /* Memory keeps the list */ } setViews(next); }, []);
  useStockListMemory('views', views, items => changeViews(validSavedViews(items) || []), VIEWS_STORAGE_KEY);
  const deskSymbol = currentView === 'asset' ? selectedAsset : currentView === 'dashboard' ? overviewSymbol : currentView === 'terminal' || currentView === 'watchlist' ? toolSymbol : null;
  usePublishOnChange(link, selectedAsset);
  usePublishOnChange(link, overviewSymbol);
  // Terminal and Watchlist report only the operator's own choices; each one leads the linked group.
  const chooseToolSymbol = useCallback((symbol: string) => { setToolSymbol(symbol); if (link) publishLinkedSymbol(link, symbol); }, [link]);
  // The group moved: follow it. Terminal and Watchlist receive the symbol as a prop and focus it themselves.
  useEffect(() => {
    if (!link || !linkedSymbol) return;
    setOverviewSymbol(linkedSymbol);
    setSelectedAsset((current) => current === null && currentView !== 'asset' ? current : linkedSymbol);
  }, [link, linkedSymbol]);
  const chooseLink = useCallback((colour: LinkColour | null) => {
    setLink(colour);
    if (colour && !linkedSymbolNow(colour) && deskSymbol) publishLinkedSymbol(colour, deskSymbol);
    setDeskNotice(colour ? `Linked: desks on this colour follow one symbol.` : 'Unlinked: this desk keeps its own symbol.');
  }, [deskSymbol]);
  const saveView = useCallback((name: string) => {
    const view: SavedDeskView = { id: crypto.randomUUID(), name, view: currentView, ...(deskSymbol ? { symbol: deskSymbol } : {}), link, ...(currentView === 'asset' && section ? { section: section.name } : {}), ...(currentView === 'dashboard' && dashboardDetail ? { detail: dashboardDetail.name } : {}), savedAt: Date.now() };
    const others = views.filter((item) => item.name !== name);
    if (others.length >= 50) { setDeskNotice('Stock Desk keeps 50 views. Remove one, then save this one.'); return; }
    changeViews([view, ...others]);
    setDeskNotice(`Saved the view “${name}”.`);
  }, [changeViews, currentView, dashboardDetail, deskSymbol, link, section, views]);
  const openView = useCallback((view: SavedDeskView) => {
    setCurrentView(view.view);
    if (view.symbol) { if (view.view === 'dashboard') setOverviewSymbol(view.symbol); else setSelectedAsset(view.symbol); setToolSymbol(view.symbol); }
    setLink(view.link ?? null);
    if (view.link && view.symbol) publishLinkedSymbol(view.link, view.symbol);
    if (view.section) setSection({ name: view.section, nonce: Date.now() });
    if (view.detail) setDashboardDetail({ name: view.detail, nonce: Date.now() });
    setDeskNotice(`Opened the view “${view.name}”.`);
  }, []);
  useEffect(()=>{onResearchContext?.({symbol:activeRequest.symbols[0]||'SPY',watchlist:watchlist.slice(0,8),view:currentView,request:activeRequest});},[activeRequest,currentView,watchlist,onResearchContext]);
  useEffect(()=>{if(researchSymbol&&/^[A-Z0-9.\-^=]{1,24}$/.test(researchSymbol)){setSelectedAsset(researchSymbol);setCurrentView('asset');}},[researchSymbol,initialMarketContext?.timeRange?.start,initialMarketContext?.timeRange?.end]);

  const toggleWatchlist = (symbol: string) => {
    setWatchlist(prev => prev.includes(symbol) ? prev.filter(s => s !== symbol) : [...prev, symbol]);
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      localStorage.setItem('alco_watchlist', JSON.stringify(watchlist));
      window.dispatchEvent(new Event(WATCHLIST_CHANGED));
    }, 400);
    return () => window.clearTimeout(timer);
  }, [watchlist]);
  // The watchlist and saved strategies are canonical records; this device keeps a cache.
  useStockListMemory('watchlist', watchlist, items => setWatchlist(items as string[]), 'alco_watchlist');
  const addToWatchlist = useCallback((symbols: string[]) => {
    const added = symbols.filter((symbol) => !watchlist.includes(symbol));
    if (added.length) setWatchlist((current) => [...current, ...added.filter((symbol) => !current.includes(symbol))]);
    setDeskNotice(added.length ? `${added.length === 1 ? added[0] : `${added.length} symbols`} added to the watchlist.` : 'Those symbols are already on the watchlist.');
  }, [watchlist]);
  const [savedStrategies, setSavedStrategies] = useState(readSavedStrategies);
  useStockListMemory('strategies', savedStrategies, items => { writeSavedStrategies(items as ReturnType<typeof readSavedStrategies>); setSavedStrategies(items as ReturnType<typeof readSavedStrategies>); }, SAVED_STRATEGIES_STORAGE_KEY);


  const handleSelectAsset = (symbol: string) => {
    setSelectedAsset(symbol);
    setCurrentView('asset');
  };

  const handleGoHome = () => {
    setCurrentView('dashboard');
  };

  const handleSendToStrategies = (symbols: string[]) => {
    setStrategyAssets(symbols);
    setCurrentView('strategies');
  };

  const runCommand = (command: DeskCommand) => {
    const action = command.action;
    if (action.kind === 'asset') { setSelectedAsset(action.symbol); setCurrentView('asset'); setSection({ name: action.section, nonce: Date.now() }); }
    else if (action.kind === 'view') { setCurrentView(action.view); if (action.detail) setDashboardDetail({ name: action.detail, nonce: Date.now() }); }
    else if (action.kind === 'watch') { setWatchlist((current) => current.includes(action.symbol) ? current : [...current, action.symbol]); setDeskNotice(`${action.symbol} is on the watchlist.`); }
    else if (action.kind === 'ask') requestResearch(marketResearchRequest(action.symbol ? `Ask AI · ${action.symbol}` : 'Ask AI · Stock Desk', action.question, { view: currentView, symbol: action.symbol || null }, action.symbol ? [action.symbol] : []));
    else if (action.kind === 'link') chooseLink(action.colour);
    else if (action.kind === 'save-view') saveView(action.name);
    else if (action.kind === 'open-view') { const view = views.find((item) => item.id === action.id); if (view) openView(view); }
    else if (action.kind === 'settings') requestResearch({ ...activeRequest, configureModel: true });
  };

  const renderActiveView = () => {
    switch (currentView) {
      case 'asset':
        return selectedAsset ? (
          <AssetView
            onResearch={requestResearch} onContext={publishContext}
            section={section}
            symbol={selectedAsset}
            initialTimeRange={selectedAsset===initialMarketContext?.symbol?initialMarketContext.timeRange:selectedAsset===sharedMarket?.symbol?sharedMarket.timeRange:undefined}
            isStarred={watchlist.includes(selectedAsset)}
            onToggleStar={() => toggleWatchlist(selectedAsset)}
            onSendToStrategies={handleSendToStrategies}
            onSelectAsset={handleSelectAsset}
          />
        ) : (
          <Dashboard onResearch={requestResearch} onContext={publishContext} onOpenCall={openCall} detail={dashboardDetail} selectedSymbol={overviewSymbol} onFocusSymbol={setOverviewSymbol} onSelectAsset={handleSelectAsset} watchlist={watchlist} onSendToStrategies={handleSendToStrategies} onOpenTerminal={() => setCurrentView('terminal')} />
        );
      case 'screener':
        return <ScreenerView onResearch={requestResearch} onContext={publishContext} onSelectAsset={handleSelectAsset} onSendToStrategies={handleSendToStrategies} onAddToWatchlist={addToWatchlist} />;
      case 'strategies':
        return <StrategiesView onResearch={requestResearch} onContext={publishContext} onSelectAsset={handleSelectAsset} watchlist={watchlist} initialAssets={strategyAssets} />;
      case 'watchlist':
        return (
          <WatchlistView
            onResearch={requestResearch} onContext={publishContext}
            linkedSymbol={link ? linkedSymbol : null} onFocusSymbol={chooseToolSymbol}
            watchlist={watchlist}
            onToggleWatchlist={toggleWatchlist}
            onSelectAsset={handleSelectAsset}
            onSendToStrategies={handleSendToStrategies}
          />
        );
      case 'portfolio':
        return <PortfolioView onResearch={onResearch ? requestResearch : undefined} onContext={publishContext} onSelectAsset={handleSelectAsset} />;
      case 'calls':
        return <EarningsCallRoom key={callFocus ? `${callFocus.symbol}:${callFocus.date}` : 'calls'} onResearch={requestResearch} onSelectAsset={handleSelectAsset} initialCall={callFocus || undefined} />;
      case 'terminal':
        return <TerminalView graphReceipt={memory.receipt} onResearch={requestResearch} onContext={publishContext} onSelectAsset={handleSelectAsset} onSendToStrategies={handleSendToStrategies} linkedSymbol={link ? linkedSymbol : null} onFocusSymbol={chooseToolSymbol} />;
      default:
        return <Dashboard onResearch={requestResearch} onContext={publishContext} onOpenCall={openCall} detail={dashboardDetail} selectedSymbol={overviewSymbol} onFocusSymbol={setOverviewSymbol} onSelectAsset={handleSelectAsset} watchlist={watchlist} onSendToStrategies={handleSendToStrategies} onOpenTerminal={() => setCurrentView('terminal')} />;
    }
  };

  const viewFallback = (
    <div className="min-h-[360px] w-full" aria-hidden="true" />
  );

  return (
    <div onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') { event.preventDefault(); event.stopPropagation(); setPaletteOpen(true); } }} className={cn(
      'liquid-shell liquid-app-scope alco-performance-shell stock-asset-quiet relative flex h-full min-h-0 w-full flex-col overflow-hidden font-sans text-(--ge-ink-2)',
      embedded ? 'rounded-[20px] border border-(--ge-hair)' : 'rounded-[28px] border border-(--ge-hair)'
    )} data-stock-desk-embedded={embedded ? 'true' : 'false'} data-stock-view={currentView}>
      <div className="alco-ambient absolute inset-0 z-0 pointer-events-none overflow-hidden">
        <div className="alco-ambient-glow absolute top-[-20%] left-[-10%] h-[50%] w-[50%] rounded-full [background:var(--ge-inset)] blur-[120px]" />
        <div className="alco-ambient-glow absolute bottom-[-20%] right-[-10%] h-[50%] w-[50%] rounded-full [background:var(--ge-inset)] blur-[120px]" />
      </div>


      {sharedMarket&&<div className="relative z-10 flex items-center gap-3 px-5 py-2 text-xs"><button className="liquid-pill px-3 py-2" onClick={()=>{setSelectedAsset(sharedMarket.symbol);setCurrentView('asset');}}>Open {sharedMarket.symbol}{sharedMarket.timeRange?' · investigation chart dates':''}</button><span className="text-(--ge-ink-3)">Observation range · price moves do not establish a news cause</span></div>}
      <header className="stock-desk-header">
        <nav className="stock-desk-sections ge-tabs" aria-label="Stock Desk sections" ref={sections}>
          {DESK_SECTIONS.map(([view, label, title]) => <button key={view} type="button" className={stockDeskNavClass(currentView === view)} aria-current={currentView === view ? 'page' : undefined}
            title={title} onClick={view === 'dashboard' ? handleGoHome : () => setCurrentView(view)}>{label}</button>)}
        </nav>
        {/* Minimal header (approved drawing, 20 Dec 2026): the sections, the search, and one button for the desk's own tools.
            What a person must know stays visible: an active link, and a view that Memory did not keep. */}
        <div className="stock-desk-actions">
          {publicView && memory.error && <button type="button" className="desk-unsaved" title={memory.error} onClick={memory.retry} aria-label="Retry saving this view to Memory">Not saved. Try again</button>}
          <button type="button" className="desk-round" aria-label="Search instruments and commands" title={`Search (${isMacPlatform() ? '⌘K' : 'Ctrl+K'})`} onClick={() => setPaletteOpen(true)}><Search strokeWidth={1.6} aria-hidden="true" /></button>
          <DeskTools link={link} linkedSymbol={link ? linkedSymbol : null} onLink={chooseLink} views={views} onSaveView={saveView} onOpenView={openView} onRemoveView={(id) => changeViews(views.filter((view) => view.id !== id))}
            memory={currentView === 'portfolio' ? <span>Holdings and paper orders stay in your private lists.</span> : currentView === 'calls' ? <span>Each call keeps its own records in Memory.</span>
              : memory.receipt?.deskDisplay===false ? <button type="button" title="Inspect the saved record in Unified Files" onClick={()=>openWindow('database','Unified Memory',{objectId:memory.receipt!.snapshotId,query:activeRequest.title})}><SavedMark />Saved in Memory. Open record</button>
              : memory.receipt ? <><button type="button" title="Open this saved view and its instruments in Neural Map" disabled={savedTrace.disabled} onClick={()=>void savedTrace.open()}><SavedMark />Saved in Memory. Open exact view</button>{savedTrace.status&&<span role="status">{savedTrace.status}</span>}</>
              : memory.error ? <span>Not saved: {memory.error}</span> : <span>Saving to Memory…</span>}>
            {/* Handoff bundle (adaptation plan §4 #16): the current view's Memory snapshot and its instruments, by canonical ID,
                to any feature. Nothing is copied; opening a destination runs no model. */}
            {!publicView ? null : memory.receipt ? <UniversalHandoffMenu origin="alco" className="ge-btn" label="Handoff" records={[
              { id: memory.receipt.snapshotId, displayLabel: activeRequest.title, kind: 'evidence', subtype: 'market_workspace_snapshot' },
              ...memory.receipt.instruments.slice(0, 59).map((item) => ({ id: item.objectId, displayLabel: item.symbol, kind: 'entity', subtype: 'market_instrument', metadata: { symbol: item.symbol } }))]} />
              : <button type="button" className="ge-btn" disabled title="Handoff opens once this view is saved to Memory" ><Send size={14} aria-hidden="true" />Handoff</button>}
            <MemoryControl featureId="market-terminal" />
            <button type="button" className="ge-btn" onClick={() => requestResearch({ ...activeRequest, configureModel: true })}>Research model</button>
          </DeskTools>
        </div>
      </header>

      {deskNotice && <p className="stock-desk-notice" role="status">{deskNotice}</p>}
      {paletteOpen && <Suspense fallback={null}><CommandPalette symbol={deskSymbol} views={views} onRun={runCommand} onInstrument={currentView === 'dashboard' ? setOverviewSymbol : handleSelectAsset} onClose={() => setPaletteOpen(false)} /></Suspense>}

      <main className="stock-desk-content relative z-10 min-h-0 flex-1 overflow-hidden">
        <div className="stock-desk-scroll absolute inset-0 overflow-y-auto overflow-x-hidden scrollbar-thin">
          <div className="stock-desk-view mx-auto max-w-[1680px] p-4 md:p-8">
            <Suspense fallback={viewFallback}>
              {renderActiveView()}
            </Suspense>
          </div>
        </div>
      </main>
    </div>
  );
}
