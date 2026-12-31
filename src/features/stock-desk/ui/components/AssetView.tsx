import WaitButton from '../../../../shared/ui/WaitButton';
import LightArt from '../../../../shared/ui/LightArt';
import {marketResearchRequest,type MarketResearchRequest} from '../lib/marketResearchRequest';
import AssetIdentity from './AssetIdentity';
import React, { Suspense, useRef, useState, useEffect, useMemo, useCallback } from 'react';
import { lazy } from '../../../../platform/lazyView';
import DictationControl from '../../../../components/ai/DictationControl';
import { appendDictation } from '../../../../shared/dictation';
import {
  AlcoApiError,
  getQuote,
  resolveMarketSymbol,
  getCompanyProfile,
  getCompanyNews,
  getIssuerNews,
  mergeIssuerNews,
  getMarketAnalysis,
  getMarketFlow,
  getTickerAltData,
  Quote,
  CompanyProfile as ApiCompanyProfile,
  NewsArticle,
  TickerAltData,
} from '../lib/api';
import { getQuoteDisplayStatus, hasRealtimeQuote } from '../lib/quoteStatus';
import { profileProvenance, quoteProvenance } from '../lib/provenance';
import { jumpToSection } from '../lib/sectionJump';
import { ProvenanceChip } from './ProvenanceChip';
import { NewsBrief, type NewsState } from './NewsBrief';
import { InstrumentHead } from './terminal/InstrumentHead';
import { WhyItMoved } from './terminal/WhyItMoved';
import './terminal/terminal.css';
import { useDailyCloses } from '../lib/dailyCloses';
import { withoutAnnotations, type ChartSnapshot } from '../lib/chartSnapshot';
import { AlternativeDataWidget } from './AlternativeDataWidget';
import { SectionHead } from '../../../../shared/ui/hubParts';
import { ArrowUpRight, ArrowDownRight, Activity, Star, Target, Eye, Send, Download } from 'lucide-react';
import { motion } from 'motion/react';
import { StrategyModal } from './StrategyModal';
import { startIntelBackgroundInvestigation, type IntelBackgroundJobStatusUpdate } from '../../../intel-search/runtime/execution/intelSearchBridge';
import { useAppStore } from '../../../../store/useAppStore';
import { useFileSystem } from '../../../../hooks/useFileSystem';
import { useIntelBridgeToastStore } from '../../../../store/useIntelBridgeToastStore';
import { IntelBridgeStatus, triggerIntelBridgeHaptic } from './IntelBridgeStatus';
import { compactFlowNumber, marketFlowForEvidence, type MarketFlowSnapshot } from '../lib/marketFlow';
import { MarketAnalysisPanel } from './MarketAnalysisPanel';
import { compactAnalysisNumber, consensusLabel, ratingsApply, type MarketAnalysisSnapshot } from '../lib/marketAnalysis';
import { AssetIntelSidebar } from './AssetIntelSidebar';
import { startVisibilityOwnedInterval, ownerWindowAtRest } from '../../../../utils/visibilityScheduler';
import { OrderFlowMicrostructurePanel } from './OrderFlowMicrostructurePanel';
import { writeIntelPendingContext } from '../../../intel-search/runtime/execution/intelPendingContext';
import { buildOrderFlowMicrostructureSnapshot, type Level2DepthSnapshot } from '../lib/orderFlowMicrostructure';
import { buildAlcoAssetIntelligencePacket, buildAlcoAssetPacket, buildAlcoAssetPacketData, persistAlcoAssetPacket } from '../lib/marketIntelligence';
import { openAlcoIntelSearchWindow } from '../lib/intelBridgeUi';
import { readSavedStrategies } from '../lib/savedStrategiesStorage';
import { IssuerChain } from './IssuerChain';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import { useScreenShown } from '../../../../platform/sessions/screenShown';
import { useBalancedCard } from '../lib/balancedColumn';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
const FilingsTimeline = lazy(() => import('./FilingsTimeline').then((module) => ({ default: module.FilingsTimeline })));
const MarketRulesPanel = lazy(() => import('./MarketRulesPanel').then((module) => ({ default: module.MarketRulesPanel })));
const FinancialsPanel = lazy(() => import('./FinancialsPanel').then((module) => ({ default: module.FinancialsPanel })));

interface AssetViewProps {
  onResearch?(request:MarketResearchRequest):void;
  onContext?(request:MarketResearchRequest):void;
  initialTimeRange?:import('../../../../shared/investigationContext').InvestigationMarketContext['timeRange'];
  symbol: string;
  isStarred?: boolean;
  onToggleStar?: () => void;
  onSendToStrategies?: (symbols: string[]) => void;
  /** Opens another asset, such as a peer, in this desk. */
  onSelectAsset?(symbol: string): void;
  /** A ⌘K jump: the section to scroll to and focus, once it has rendered. */
  section?: { name: import('../lib/commandRegistry').AssetSection; nonce: number } | null;
}

const ChartDesk = lazy(() => import('./ChartDesk'));
const CatalystTiming = lazy(() => import('./CatalystTiming'));
const CompanyValuation = lazy(() => import('./CompanyValuation'));
const CompanyPeers = lazy(() => import('./CompanyPeers'));
const OptionsModelPanel = lazy(() => import('./OptionsModelPanel'));
const LiveModelsPanel = lazy(() => import('./LiveModelsPanel'));

export function AssetView({ symbol, isStarred, onToggleStar, onSendToStrategies,onSelectAsset,initialTimeRange,onResearch,onContext,section }: AssetViewProps) {
  const assetRoot = useRef<HTMLDivElement>(null);
  const openWindow = useAppStore((state) => state.openWindow);
  const addAppData = useAppStore((state) => state.addAppData);
  const pushBridgeToast = useIntelBridgeToastStore((state) => state.pushToast);
  const { saveFile } = useFileSystem();
  // The quote and profile keep the symbol they were read for: right after a symbol change, the previous symbol's
  // values are never shown under the new name, and its peers card is not mounted (and read) twice.
  const [quoteEntry, setQuoteEntry] = useState<{ symbol: string; value: Quote | null } | null>(null);
  const [profileEntry, setProfileEntry] = useState<{ symbol: string; value: ApiCompanyProfile } | null>(null);
  const quote = quoteEntry?.symbol === symbol ? quoteEntry.value : null, profile = profileEntry?.symbol === symbol ? profileEntry.value : null;
  const [chartSymbol, setChartSymbol] = useState<string|null>(null);
  const recordChartCoverage = useCallback((instrument:string, observed:boolean) => {
    setChartSymbol(current => observed ? instrument : current === instrument ? null : current);
  },[]);
  const [providerNews, setNews] = useState<NewsArticle[]>([]), [memoryNews, setMemoryNews] = useState<NewsArticle[]>([]);
  // Canonical Memory reporting about the issuer first, then the provider's company feed (adaptation plan §3.4).
  const news = useMemo(() => mergeIssuerNews(memoryNews, providerNews), [memoryNews, providerNews]);
  const [chart, setChart] = useState<ChartSnapshot | null>(null), chartSymbols = useMemo(() => [symbol], [symbol]);
  const [timingArticle, setTimingArticle] = useState<NewsArticle | null>(null);
  const [flow, setFlow] = useState<MarketFlowSnapshot | null>(null);
  const [observedDepth, setObservedDepth] = useState<Level2DepthSnapshot | null>(null);
  const [analysis, setAnalysis] = useState<MarketAnalysisSnapshot | null>(null);
  const [altData, setAltData] = useState<TickerAltData | null>(null);
  // Each read says when it is still coming or has failed, so nothing is shown as "none" or "pending" for good.
  const [providerNewsState, setProviderNewsState] = useState<NewsState>('loading'), [memoryNewsState, setMemoryNewsState] = useState<NewsState>('loading');
  const [flowFailed, setFlowFailed] = useState(false), [analysisFailed, setAnalysisFailed] = useState(false);
  const [newsTry, setNewsTry] = useState(0), [dataTry, setDataTry] = useState(0), [quoteTry, setQuoteTry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savedStrategies, setSavedStrategies] = useState<any[]>([]);
  const [selectedStrategy, setSelectedStrategy] = useState<any | null>(null);
  const [intelQuery, setIntelQuery] = useState('');
  const [dictating, setDictating] = useState(false);
  const [backgroundIntelSessionId, setBackgroundIntelSessionId] = useState<string | null>(null);
  const [backgroundIntelStatus, setBackgroundIntelStatus] = useState<IntelBackgroundJobStatusUpdate | null>(null);
  const [packetDownloadStatus, setPacketDownloadStatus] = useState<string | null>(null);
  const lastBridgeStatus = useRef<string | null>(null);

  useEffect(() => {
    // F-047: the strategies migration moves the legacy key, so read through its owner.
    setSavedStrategies(readSavedStrategies());
  }, []);

  const getStrategyForSymbol = (symbol: string) => {
    return savedStrategies.find(s => s.suggestedAssets?.some((a: any) => a.symbol === symbol) || s.chartConfig?.primaryAsset === symbol);
  };

  useEffect(() => {
    const controller = new AbortController();
    const current = () => !controller.signal.aborted;
    setLoading(true); setError(null); setQuoteEntry(null); setProfileEntry(null);
    setFlow(null); setAnalysis(null); setAltData(null);
    void getCompanyProfile(symbol, controller.signal).then(value => {
      if (!current()) return null;
      setProfileEntry({ symbol, value });
      return getTickerAltData(symbol, value.name || symbol);
    }).then(value => { if (current() && value) setAltData(value); }).catch(() => undefined);
    return () => controller.abort();
  }, [symbol]);

  useEffect(() => {
    const controller = new AbortController();
    setNews([]); setProviderNewsState('loading');
    const from = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
    const to = new Date().toISOString().slice(0, 10);
    void getCompanyNews(symbol, from, to, controller.signal)
      .then(value => { if (!controller.signal.aborted) { setNews(value); setProviderNewsState('ready'); } })
      .catch(() => { if (!controller.signal.aborted) setProviderNewsState('failed'); });
    return () => controller.abort();
  }, [symbol, newsTry]);

  // Memory's reporting is matched by the company's name, so it is read once the profile is here.
  useEffect(() => {
    const controller = new AbortController();
    setMemoryNews([]); setMemoryNewsState('loading');
    if (profileEntry?.symbol === symbol) void getIssuerNews(symbol, profileEntry.value.name || '', controller.signal)
      .then(items => { if (!controller.signal.aborted) { setMemoryNews(items); setMemoryNewsState('ready'); } })
      .catch(() => { if (!controller.signal.aborted) setMemoryNewsState('failed'); });
    return () => controller.abort();
  }, [symbol, profileEntry, newsTry]);

  useEffect(() => {
    let stale = false;
    setFlowFailed(false); setAnalysisFailed(false);
    void getMarketFlow(symbol, 35, 'full').then(value => { if (!stale) setFlow(value); }).catch(() => { if (!stale) setFlowFailed(true); });
    void getMarketAnalysis(symbol).then(value => { if (!stale) setAnalysis(value); }).catch(() => { if (!stale) setAnalysisFailed(true); });
    return () => { stale = true; };
  }, [symbol, dataTry]);

  // Refresh only the quote snapshot while the asset is open. The expensive profile,
  // news, flow, analysis, and alternative-data requests keep their own cadences.
  const ownerWindow=useOwnerWindow();
  const shown = useScreenShown();
  useEffect(() => {
    if (!shown) return;
    const controller = new AbortController();
    let inFlight = false;
    let hasQuote = Boolean(quote);
    let initial = !hasQuote;
    let retryTimer: number | undefined;
    const refreshQuote = async () => {
      if (inFlight || controller.signal.aborted || ownerWindowAtRest(ownerWindow)) return;
      ownerWindow.clearTimeout(retryTimer);
      inFlight = true;
      try {
        const value = await getQuote(symbol, controller.signal);
        if (controller.signal.aborted) return;
        if (!Number.isFinite(value?.c) || value.c <= 0 ||
          (value.symbol && resolveMarketSymbol(value.symbol) !== resolveMarketSymbol(symbol))) {
          throw new Error('The quote did not match the selected asset.');
        }
        hasQuote = true;
        setQuoteEntry({ symbol, value });
        setError(null);
      } catch (failure) {
        if (controller.signal.aborted) return;
        // Only the first transient failure gets one early retry. A normal
        // refresh or a visibility resume supersedes any pending timer.
        const refused = failure instanceof AlcoApiError && (failure.kind === 'rate_limit' || failure.kind === 'auth');
        if (hasQuote) setQuoteEntry(current => current?.value && current.symbol === symbol
          ? { ...current, value: { ...current.value, stale: true } } : current);
        else if (initial && !refused && hasRealtimeQuote(symbol)) retryTimer = ownerWindow.setTimeout(refreshQuote, 2_000);
        else setError('The quote could not be loaded. Try again later.');
      } finally {
        initial = false;
        inFlight = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void refreshQuote();
    const scheduler = startVisibilityOwnedInterval(refreshQuote, 30_000, { ownerWindow });
    return () => {
      scheduler.stop();
      ownerWindow.clearTimeout(retryTimer);
      controller.abort();
    };
  }, [symbol, quoteTry, ownerWindow, shown]);

  // Keep every hook above the loading/error exits. Asset data arrives in two
  // phases, so placing this memo below an early return changes the hook count
  // between renders and crashes React when a user opens an asset.
  const orderFlow = useMemo(
    () => quote ? { ...buildOrderFlowMicrostructureSnapshot({ symbol, flow, quote }),
      level2: observedDepth?.symbol.toUpperCase() === symbol.toUpperCase() ? observedDepth : null } : null,
    [symbol, flow, quote, observedDepth],
  );

  const currentResearch=useMemo(()=>marketResearchRequest('Asset research · '+symbol,'Research this asset with dated public sources. Check quote freshness, headline relevance, business risks and missing data. Separate observations from proposals.',{symbol,quote,...(chart?.symbol===symbol?{chart:withoutAnnotations(chart)}:{}),headlines:news.slice(0,4).map(item=>({title:item.headline,url:item.url,source:item.source}))},[symbol]),[symbol,quote,news,chart]);
  const closes=useDailyCloses(chartSymbols);
  // Who runs the company sits in whichever overview column ends higher, so neither column ends early (F-148).
  const priceColumn=useRef<HTMLDivElement>(null),contextColumn=useRef<HTMLElement>(null);
  // Balanced once the asset's columns are drawn: the profile and the quote can arrive in either order.
  const officers=useBalancedCard(profile&&quote&&!loading&&!error?symbol:'',{left:priceColumn,right:contextColumn},ownerWindow);
  useEffect(()=>onContext?.(currentResearch),[currentResearch,onContext]);
  // A ⌘K jump (adaptation plan §3.1): scroll to the section once it renders, hold it while the page settles, focus it.
  // Keyed on the command alone: a later symbol change (search, a link) never re-runs a jump or takes focus.
  useEffect(() => section ? jumpToSection(() => assetRoot.current?.querySelector<HTMLElement>(`[data-stock-section="${section.name}"]`), { win: ownerWindow }) : undefined, [section?.nonce]);
  if (loading || (!error && quoteEntry?.symbol !== symbol)) {
    return (
      <div className="h-full min-h-[50vh] p-4">
        <LoadingSkeleton label="Loading the asset" shape="chart" height={280} />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-full min-h-[50vh] flex-col items-center justify-center gap-4 text-center">
        <Activity className="h-12 w-12 text-red-500/50" />
        <p className="text-lg text-red-400">{error}</p>
        <button type="button" className="ge-btn" onClick={() => { setError(null); setQuoteTry((value) => value + 1); }}>Retry</button>
      </div>
    );
  }

  if (!quote) {
    return (
      <div className="flex h-full min-h-[50vh] items-center justify-center text-(--ge-ink-3)">
        Asset not found.
      </div>
    );
  }

  const chartDesk = <Suspense fallback={<div className="desk-chart-wait" role="status">Loading the chart…</div>}><ChartDesk symbol={symbol} symbols={chartSymbols} onSymbol={onSelectAsset} initialTimeRange={initialTimeRange} onCoverage={recordChartCoverage} onSnapshot={setChart} /></Suspense>;
  if (!profile) return <section className="ge-card desk-chart-card" aria-label={`${symbol} chart`}><InstrumentHead symbol={symbol} quote={quote} closes={closes[symbol]} level={1} />{chartDesk}<p className="desk-note" role="status">Company details are still loading. The chart is ready.</p></section>;

  const currentPrice = quote.c;
  const priceChange = Number.isFinite(quote.d) ? quote.d : quote.pc && quote.pc > 0 ? currentPrice - quote.pc : undefined;
  const priceChangePercent = Number.isFinite(quote.dp) ? quote.dp
    : priceChange != null && quote.pc && quote.pc > 0 ? (priceChange / quote.pc) * 100 : undefined;
  const quoteStatus = getQuoteDisplayStatus(quote);
  
  const move = priceChange ?? priceChangePercent;
  const isPositive = move != null && move > 0;
  const Icon = isPositive ? ArrowUpRight : ArrowDownRight;

  // quote is guaranteed here, so the memoized snapshot is available as well.
  if (!orderFlow) return null;

  const buildAssetIntelPacketBundle = async (query?: string) => {
    const prompt = query?.trim() || intelQuery.trim() || `Run a full market intelligence search on ${symbol}.`;
    const packetData = buildAlcoAssetPacketData({
      symbol,
      quote,
      profile,
      news,
      flow,
      analysis,
      altData,
      orderFlow,
      task: prompt,
    });
    await persistAlcoAssetPacket(packetData);
    const packetText = buildAlcoAssetPacket({
      data: packetData,
      symbol,
      quote,
      profile,
      news,
      flow,
      analysis,
      altData,
      orderFlow,
      task: prompt,
    });
    const intelPrompt = [
      prompt,
      '',
      'Use this complete $ALCO ticker packet as source material. Preserve source caveats, distinguish observed vs estimated data, and route conclusions back to Intel Search blackboard, sentinel, dossier, alerts, and market-catalyst-watch consumers.',
      '',
      packetText,
    ].join('\n');
    const graphPacket = buildAlcoAssetIntelligencePacket({ data: packetData, packetText });
    const packetFileName = `${symbol.toUpperCase()}_ALCO_Asset_Packet_${new Date(packetData.generatedAt).toISOString().replace(/[:.]/g, '-')}.json`;
    const packetArtifact = {
      name: packetFileName,
      title: packetData.title,
      kind: 'alco_asset_packet',
      sourceApp: '$ALCO Asset View',
      symbol: packetData.symbol,
      summary: packetText.slice(0, 2400),
      packetText,
      data: packetData,
      modelInput: packetData.modelInput,
      sections: packetData.sections,
      routing: packetData.routing,
      sentinelContract: packetData.sections.sentinelIntelContract,
      intelligencePacketId: graphPacket.id,
      transferTargets: packetData.routing.primaryConsumers,
    };

    return {
      prompt,
      packetData,
      packetText,
      intelPrompt,
      graphPacket,
      packetFileName,
      packetArtifact,
    };
  };

  const downloadAssetPacket = async () => {
    const bundle = await buildAssetIntelPacketBundle(`Download full research packet for ${symbol}.`).catch(() => null);
    if (!bundle) { setPacketDownloadStatus('The data could not be prepared. Try again.'); return; }
    const { packetFileName, packetArtifact } = bundle;
    const retained=saveFile(packetFileName, 'application/json', packetArtifact, '$ALCO Asset View',{projectToWorldMemory:false,memory:{record:'market_packet',labels:['Stock Desk']}});
    if(addAppData('alco-asset-packets', { type: 'alco_asset_packet_download', content: packetArtifact }).status==='rejected'){pushBridgeToast({source:'Stock Desk',title:'The copy was not saved',message:'This device could not keep a copy of the research file. The download still starts.'});}
    const blob = new Blob([JSON.stringify(packetArtifact, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = packetFileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1200);
    setPacketDownloadStatus(retained.status==='rejected'?'Downloaded, not saved here':'Saved + downloaded');
    window.setTimeout(() => setPacketDownloadStatus(null), 2600);
  };

  const sendToIntelSearch = async (query?: string) => {
    if(onResearch){onResearch({...currentResearch,question:query||intelQuery||currentResearch.question});return;}
    lastBridgeStatus.current = null;
    const {
      packetData,
      intelPrompt,
      graphPacket,
      packetFileName,
      packetArtifact,
    } = await buildAssetIntelPacketBundle(query);
    const retained=saveFile(packetFileName, 'application/json', packetArtifact, '$ALCO Asset View',{projectToWorldMemory:false,memory:{record:'market_packet',labels:['Stock Desk']}});
    if(retained.status==='rejected'){pushBridgeToast({source:'$ALCO Asset View',title:'The research file was not saved',message:'Unified Files had no room for it, so research did not start. Download the file, or free some room in Unified Files.'});return;}
    if(addAppData('alco-asset-packets', { type: 'alco_asset_packet', content: packetArtifact }).status==='rejected'){pushBridgeToast({source:'Stock Desk',title:'The research file was not saved everywhere',message:'One place could not keep it, so research did not start. The copies that were saved stay.'});return;}
    if(addAppData('dossier-inbox', { type: 'alco_asset_packet', content: packetArtifact }).status==='rejected'){pushBridgeToast({source:'Stock Desk',title:'The research file was not saved everywhere',message:'One place could not keep it, so research did not start. The copies that were saved stay.'});return;}

    const sessionId = startIntelBackgroundInvestigation({
      scope: 'alco',
      source: '$ALCO Asset View',
      title: `${symbol} $ALCO Asset Intel`,
      prompt: intelPrompt,
      onStatus: (update) => {
        setBackgroundIntelStatus(update);
        if (lastBridgeStatus.current !== update.status) {
          triggerIntelBridgeHaptic(update);
          lastBridgeStatus.current = update.status;
        }
      },
    });
    setBackgroundIntelSessionId(sessionId);
    pushBridgeToast({
      source: '$ALCO Asset View',
      title: 'Sent to Intel Search',
      message: `${symbol.toUpperCase()} research file is saved and open in Intel Search.`,
      sessionId,
    });
    try {
      writeIntelPendingContext({
        scope: 'alco',
        source: '$ALCO Asset View',
        title: `${symbol} $ALCO Asset Intel`,
        prompt: intelPrompt.slice(0, 55_000),
        sessionId,
        packetFileName,
        intelligencePacketId: graphPacket.id,
        symbol: packetData.symbol,
        createdAt: packetData.generatedAt,
      });
    } catch (storageError) {
      console.warn('Unable to persist Intel Search pending context fallback', storageError);
    }
    openAlcoIntelSearchWindow(openWindow, {
      source: '$ALCO Asset View',
      sessionId,
      symbol: packetData.symbol,
      packetFileName,
      packetKind: 'alco_asset_packet',
    });
  };

  const waiting = (failed: boolean) => failed ? 'Not read' : 'Pending';
  const newsState: NewsState = providerNewsState === 'loading' || memoryNewsState === 'loading' ? 'loading' : providerNewsState === 'failed' || memoryNewsState === 'failed' ? 'failed' : 'ready';
  const unread = (what: string) => <div className="ge-card flex flex-wrap items-center gap-3 p-4 text-sm text-(--ge-ink-3)" role="alert">
    <span>{what} for {symbol} could not be read.</span><button type="button" className="ge-btn ge-btn-small" onClick={() => setDataTry((value) => value + 1)}>Try again</button></div>;
  const latestBar = flow ? marketFlowForEvidence(flow).latest : undefined;
  const bridgeContext = [
    { label: 'Quote', value: `$${currentPrice.toFixed(2)} ${profile.currency}` },
    { label: 'Move', value: priceChangePercent == null ? '—' : `${priceChangePercent > 0 ? '+' : ''}${priceChangePercent.toFixed(2)}%` },
    // A source can leave out the day's high and low (the summary request failed).
    { label: 'Range', value: quote.l && quote.h ? `$${quote.l.toFixed(2)} - $${quote.h.toFixed(2)}` : '--' },
    { label: 'Sector', value: profile.finnhubIndustry || 'Unknown' },
    { label: 'Headlines', value: `${news.length} loaded` },
    { label: 'Exchange', value: profile.exchange || 'N/A' },
    { label: 'Consensus', value: consensusLabel(analysis, profile.instrumentType) },
    { label: 'Mean Target', value: analysis?.priceTargets.mean ? `$${analysis.priceTargets.mean.toFixed(2)}` : ratingsApply(profile.instrumentType) ? waiting(analysisFailed) : 'Not rated' },
    { label: 'Inst Shares', value: analysis?.institutionalHoldings.institutionalHoldingsShares ? compactAnalysisNumber(analysis.institutionalHoldings.institutionalHoldingsShares) : waiting(analysisFailed) },
    { label: 'Daily volume', value: latestBar ? compactFlowNumber(latestBar.volume) : waiting(flowFailed) },
    { label: 'Volume vs prior', value: latestBar?.volumeVsAverage === undefined ? 'Unavailable' : `${latestBar.volumeVsAverage.toFixed(2)}× (${latestBar.volumeBaselineSessions} sessions)` },
  ];

  const bridgePrompts = [
    `Find near-term catalysts for ${symbol}`,
    `Analyze reported volume and market depth for ${symbol}`,
    `Search risks and controversies for ${symbol}`,
    `Compare ${symbol} against sector peers`,
    `Build a bearish and bullish evidence table for ${symbol}`,
  ];

  const isEquity=String(profile.instrumentType || 'EQUITY').toUpperCase() === 'EQUITY';
  return (
    <motion.div
      ref={assetRoot}
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="flex flex-col gap-6 h-full"
    >
      {/* Header: who the instrument is, its price, where the price sits today and the main numbers (18 Dec 2026).
          One card; it wraps by the space the desk has (a docked or floating window), not by the screen width. */}
      <header className="stock-asset-header ge-card" data-stock-section="overview" tabIndex={-1}>
        <LightArt className="stock-asset-art" x={0.56} y={0} strength={0.5} />
        <div className="stock-asset-top ge-over-art">
          <div className="stock-asset-mark"><AssetIdentity symbol={symbol} website={profile.weburl} logo={profile.logo}/></div>
          <div className="stock-asset-names">
            <p className="stock-asset-line ge-figure"><span className="stock-asset-symbol">{symbol}</span>{profile.exchange && <span> · {profile.exchange}</span>}</p>
            <div className="stock-asset-title">
              <h1>{profile.name || symbol}</h1>
              {onToggleStar && (
                <button type="button" onClick={onToggleStar} className="stock-asset-star" aria-pressed={!!isStarred}
                  aria-label={isStarred ? 'Remove from Watchlist' : 'Add to Watchlist'} title={isStarred ? 'Remove from Watchlist' : 'Add to Watchlist'}>
                  <Star className="h-[18px] w-[18px]" />
                </button>
              )}
            </div>
            <p className="stock-asset-about">{[profile.finnhubIndustry, profile.country, profile.currency].filter(Boolean).join(' · ')}</p>
          </div>
          <div className="stock-asset-price-block">
            <p className="stock-asset-last" key={currentPrice}><strong>${currentPrice.toFixed(2)}</strong>{profile.currency && <span>{profile.currency}</span>}</p>
            <p className="stock-asset-move" data-move={!move ? 'neutral' : isPositive ? 'up' : 'down'}>
              {!!move && <Icon className="h-4 w-4" aria-hidden="true" />}
              <span>{move == null ? 'Change unavailable' : move === 0 ? 'Unchanged' : isPositive ? 'Up' : 'Down'}
                {priceChange != null && ` $${Math.abs(priceChange).toFixed(2)}`}
                {priceChangePercent != null && ` (${Math.abs(priceChangePercent).toFixed(2)}%)`}</span>
            </p>
            <p className="stock-asset-status" title={`${quoteStatus.provider}: ${quoteStatus.detail}`}>
              {(quoteStatus.quality === 'stale' || quoteStatus.quality === 'unavailable') && <span data-quality={quoteStatus.quality}>{quoteStatus.label} quote</span>}
              {quoteStatus.session && <span>{quoteStatus.session}</span>}
              <ProvenanceChip provenance={quoteProvenance(quote)} />
            </p>
          </div>
        </div>
        <div className="stock-asset-strip ge-over-art">
          <HeaderFigures profile={profile} quote={quote} />
          <div className="stock-asset-actions">
            {packetDownloadStatus && <span className="stock-asset-note" role="status">{packetDownloadStatus}</span>}
            {onSendToStrategies && (getStrategyForSymbol(symbol)
              ? <button type="button" className="ge-btn ge-btn-small" onClick={() => setSelectedStrategy(getStrategyForSymbol(symbol))} title="View Strategy"><Eye className="h-3.5 w-3.5" aria-hidden="true" />Strategy</button>
              : <button type="button" className="ge-btn ge-btn-small" onClick={() => onSendToStrategies([symbol])} title="Generate Strategy"><Target className="h-3.5 w-3.5" aria-hidden="true" />New strategy</button>)}
            <WaitButton className="ge-btn ge-btn-small" onPress={downloadAssetPacket} title="Download everything shown for this asset as one file" icon={<Download className="h-3.5 w-3.5" aria-hidden="true" />} waiting="Preparing…">Download data</WaitButton>
          </div>
        </div>
      </header>

      <div className="stock-asset-overview">
        <div ref={priceColumn} className="stock-asset-price" data-stock-section="chart" tabIndex={-1}>
          <section className="ge-card desk-chart-card" aria-label={`${symbol} chart`}>{chartDesk}</section>
          <div data-stock-section="news" tabIndex={-1}><NewsBrief symbol={symbol} name={profile.name} news={news} state={newsState} onRetry={() => setNewsTry((value) => value + 1)} price={{ value: currentPrice, currency: quote.currency, quote }} onResearch={(request) => onResearch?.(request)} onTiming={setTimingArticle} /></div>
          {timingArticle && <Suspense fallback={null}><CatalystTiming key={`${symbol}:${timingArticle.id}`} symbol={symbol} profile={profile} article={timingArticle} quote={quote} onClose={() => setTimingArticle(null)} onResearch={onResearch} /></Suspense>}
          {analysisFailed && !analysis ? unread('Analyst and ownership data') : <MarketAnalysisPanel snapshot={analysis} symbol={symbol} instrumentType={profile.instrumentType} />}
          {/* Who runs the company, equities only: a card that useBalancedCard places in this slot or the company column's,
              whichever ends higher (F-148). The peers that come in the same answer take the full width below. */}
          {isEquity && <div ref={officers.slots.left} style={{ display: 'contents' }}/>}
        </div>
        <aside ref={contextColumn} className="stock-asset-context" aria-label="Company and data sources">
          <WhyItMoved symbol={symbol} closes={closes[symbol]} headlines={news} />
          <div data-stock-section="rules" tabIndex={-1}><Suspense fallback={null}><MarketRulesPanel symbol={symbol} referencePrice={currentPrice || undefined} /></Suspense></div>
          <CompanyProfilePanel profile={profile} />
          <AssetIntelSidebar
            symbol={symbol}
            quote={quote}
            news={news}
            flow={flow}
            hasChart={chartSymbol===symbol}
            hasOrderFlow={observedDepth?.symbol.toUpperCase() === symbol.toUpperCase()}
            analysis={analysis}
            altData={altData}
          />
          <IssuerChain symbol={symbol} companyName={profile.name} />
          {isEquity && <div ref={officers.slots.right} style={{ display: 'contents' }}/>}
        </aside>
      </div>
      {isEquity && <div data-stock-section="peers" tabIndex={-1}><Suspense fallback={null}><CompanyPeers key={symbol} symbol={symbol} officersHost={officers.host} onSelectAsset={onSelectAsset} onSendToStrategies={onSendToStrategies} /></Suspense></div>}
      <Suspense fallback={null}><div className="stock-valuation-host" data-stock-section="valuation" tabIndex={-1}><CompanyValuation key={symbol} symbol={symbol} onResearch={onResearch} /></div></Suspense>
      <Suspense fallback={null}><LiveModelsPanel key={`live-models:${symbol}`} symbol={symbol} /></Suspense>
      <section className="ge-card" aria-label="Attention and disclosures"><AlternativeDataWidget symbol={symbol} companyName={profile.name || symbol} /></section>
      {flowFailed && !flow && unread('Daily price and volume')}
      <OrderFlowMicrostructurePanel snapshot={orderFlow} flow={flow} symbol={symbol} onDepthChange={setObservedDepth} />

      {/* Listed equities and funds only: crypto pairs, indexes and futures have no US-listed equity options here. */}
      {['EQUITY', 'ETF'].includes(String(profile.instrumentType || '').toUpperCase()) && <div data-stock-section="options" tabIndex={-1}><Suspense fallback={null}><OptionsModelPanel symbol={symbol} quote={quote} onResearch={onResearch} /></Suspense></div>}
      <div data-stock-section="financials" tabIndex={-1}><Suspense fallback={null}><FinancialsPanel symbol={symbol} /></Suspense></div>
      <div data-stock-section="filings" tabIndex={-1}><Suspense fallback={null}><FilingsTimeline symbol={symbol} /></Suspense></div>

      {/* Intel Search */}
      <section className="stock-ask ge-card" aria-label={`Ask Intel Search about ${symbol}`}>
        <h3>Ask Intel Search about {symbol}</h3>
        {backgroundIntelStatus && <IntelBridgeStatus update={backgroundIntelStatus} compact />}
        <div className="stock-ask-composer ge-composer">
          <textarea aria-label={`Question about ${symbol}`} value={intelQuery} onChange={(event) => setIntelQuery(event.target.value)} placeholder={`What do you want to know about ${symbol}?`} />
          <div className="ge-composer-row">
            <DictationControl sessionKey={symbol} onBusyChange={setDictating} onTranscript={text => setIntelQuery(current => appendDictation(current, text))} />
            {backgroundIntelSessionId && <button type="button" className="ge-composer-quiet" onClick={() => openAlcoIntelSearchWindow(openWindow, { source: '$ALCO Asset View', sessionId: backgroundIntelSessionId, symbol, packetKind: 'alco_asset_packet' })}><Eye size={15} aria-hidden="true" />See its work</button>}
            <WaitButton className="ge-btn ge-btn-primary ge-btn-small ge-composer-end" disabled={dictating} onPress={() => sendToIntelSearch()} icon={<Send size={14} aria-hidden="true" />} waiting="Preparing…">Run in background</WaitButton>
          </div>
        </div>
        <div className="stock-ask-ideas" role="group" aria-label="Suggested questions">
          {bridgePrompts.map((prompt) => <button key={prompt} type="button" onClick={() => sendToIntelSearch(prompt)}>{prompt}</button>)}
        </div>
        <details>
          <summary>What Intel Search receives</summary>
          <dl>{bridgeContext.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>
        </details>
      </section>

      <StrategyModal 
        isOpen={!!selectedStrategy} 
        onClose={() => setSelectedStrategy(null)} 
        onTest={()=>{const symbols=(selectedStrategy?.suggestedAssets||[]).map((item:any)=>String(item.symbol||'')).filter(Boolean).slice(0,8);setSelectedStrategy(null);onSendToStrategies(symbols.length?symbols:[symbol]);}}
        strategy={selectedStrategy} 
      />
    </motion.div>
  );
}

/** Where the price sits in today's range and the main numbers, in the header's second row. */
function HeaderFigures({ profile, quote }: { profile: ApiCompanyProfile; quote: Quote }) {
  // A source may not publish every field: the exchange's real-time last sale has no opening price (found natively
  // 24 Nov 2026 during trading hours, where this band crashed the desk). A missing value is left out, never shown as 0.
  const known = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
  const money = (value: number) => `$${value.toFixed(2)}`;
  const ranged = known(quote.h) && known(quote.l) && quote.h > quote.l;
  const position = ranged ? Math.max(0, Math.min(100, ((quote.c - quote.l!) / (quote.h! - quote.l!)) * 100)) : null;
  const facts: Array<[string, string]> = [
    ['Open', known(quote.o) ? money(quote.o) : ''],
    ['Previous close', known(quote.pc) ? money(quote.pc) : ''],
    ['Volume', known(quote.v) ? compactAnalysisNumber(quote.v) : ''],
    ['Market cap', profile.marketCapitalization ? `$${compactAnalysisNumber(profile.marketCapitalization)}` : ''],
    ['Shares out', profile.shareOutstanding ? compactAnalysisNumber(profile.shareOutstanding) : ''],
  ];
  return <>
    {position !== null && <div className="stock-asset-range" role="img" aria-label={`Today's range from ${money(quote.l!)} to ${money(quote.h!)}; the price is ${Math.round(position)}% of the way up`}>
      <span className="stock-asset-range-label">Day range</span>
      <span className="stock-asset-range-line"><i style={{ width: `${position}%` }} /></span>
      <span className="stock-asset-range-ends ge-figure"><span>{quote.l!.toFixed(2)}</span><span>{quote.h!.toFixed(2)}</span></span>
    </div>}
    <dl className="stock-asset-figures">{facts.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="ge-figure">{value}</dd></div>)}</dl>
  </>;
}

/** The company in short: what it does, where it is listed, and how to reach it. */
function CompanyProfilePanel({ profile }: { profile: ApiCompanyProfile }) {
  return <section aria-label="Company"><SectionHead title="Company" />
    <div className="ge-card stock-company">
      <p><strong>{profile.name}</strong>{profile.finnhubIndustry && <span>{profile.finnhubIndustry}</span>}</p>
      <dl className="stock-company-facts">{([['Exchange', profile.exchange], ['Country', profile.country], ['Currency', profile.currency], ['Listed', profile.ipo]] as Array<[string, string | undefined]>).filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {(profile.weburl || profile.phone) && <div className="desk-actions">{profile.weburl && <a className="ge-btn ge-btn-small" href={profile.weburl} target="_blank" rel="noreferrer">{profile.weburl.replace(/^https?:\/\/(www\.)?|\/$/g, '')}</a>}{profile.phone && <span className="stock-company-phone">{profile.phone}</span>}</div>}
      <p className="stock-company-source"><span>Company facts</span><ProvenanceChip provenance={profileProvenance(profile)} /></p>
    </div></section>;
}
