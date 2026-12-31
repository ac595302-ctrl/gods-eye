import InvestigationPin from '../../../investigations/ui/InvestigationPin';
import { investigationContextSchema, type InvestigationMarketContext } from '../../../../shared/investigationContext';
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { chartCandles, getCandles, getIssuerTimeline, marketChartEndpoint, type TimelineMarker } from '../lib/api';
import type { IChartApi, ISeriesApi, ISeriesMarkersPluginApi, SeriesMarker, Time, UTCTimestamp } from 'lightweight-charts';
import { comparePrices, priceEvidence, priceCalendar, type ComparisonLine, type PriceSeries } from '../../shared/priceComparison';
import { ChartEvidence } from './ChartEvidence';
import { CHART_RANGES, type ChartRange } from '../lib/chartSetup';
import { chartWindow, chartPercent, priceLabels, priceWindowKey, firstSession, comparisonKey, isRetired, keepPageScrolling, localDateTime, localTime, retireChart, timelineStart, type ChartState } from '../lib/chartState';
import { chartData, measurementIssue } from '../lib/chartCandles';
import { useAppStore } from '../../../../store/useAppStore';
import { lookColour, shownLook } from '../../../../platform/theme/appLook';
import { useAppLook } from '../../../../platform/theme/useAppLook';
import type { ThemeName } from '../../../../platform/theme/themeColour';
import './marketChart.css';

const COMPARE = ['SPY', 'QQQ'] as const;
const RANK = { earnings: 0, event: 1, report: 2, news: 3 } as const;
const KIND_LABEL = { earnings: 'Earnings', event: '8-K event', report: 'Report', news: 'Memory news' } as const;
/** One marker below the bar for the day's most significant filing record, one above it for the day's Memory articles.
 * Letters stay single (E, Q, K, F; an 8-K event is the gold square) so markers on the newest bars are not clipped. */
function seriesMarkers(byTime: Map<number, TimelineMarker[]>): SeriesMarker<Time>[] {
  const out: SeriesMarker<Time>[] = [];
  for (const [time, list] of byTime) {
    const filed = list.filter((item) => item.kind !== 'news').sort((a, b) => RANK[a.kind] - RANK[b.kind]), news = list.filter((item) => item.kind === 'news');
    if (filed.length) {
      const top = filed[0], report = top.label.match(/\((10-K|10-Q|20-F)/)?.[1];
      out.push({ time: time as UTCTimestamp, position: 'belowBar', shape: top.kind === 'earnings' ? 'circle' : 'square', size: 0.9,
        color: top.kind === 'earnings' ? '#9fd8e6' : top.kind === 'event' ? '#c9b98f' : '#8ca4b5', text: top.kind === 'earnings' ? 'E' : top.kind === 'event' ? '' : report === '10-K' ? 'K' : report === '20-F' ? 'F' : 'Q' });
    }
    // No count text: a two-digit count covered the newest candles. The dot grows a little with the day's coverage and the
    // hover list names every article.
    if (news.length) out.push({ time: time as UTCTimestamp, position: 'aboveBar', shape: 'circle', size: news.length >= 10 ? 1 : news.length > 1 ? 0.8 : 0.6, color: '#7fb9cc', text: '' });
  }
  return out.sort((a, b) => Number(a.time) - Number(b.time));
}

type Quote = {open: number; high: number; low: number; close: number};
const quoteText = (row: Quote) => ['O\u00a0' + row.open, 'H\u00a0' + row.high, 'L\u00a0' + row.low, 'C\u00a0' + row.close].join(' · ');

/** The chart's ground, text and lines in the app's look (Blue or Dark). The candles, volume and markers are data
 * colours and stay as they are in both looks. */
function chartPaint(library: typeof import('lightweight-charts'), look: ThemeName, onCard = false) {
  const ink = (colour: string) => lookColour(colour, 'ink', look);
  return { layout: { background: { type: library.ColorType.Solid, color: onCard ? 'transparent' : lookColour('#071322', 'surface', look) }, textColor: ink('#90a8be'), fontSize: 10, attributionLogo: true, panes: { separatorColor: ink('#91a9bd1c'), separatorHoverColor: ink('#91a9bd3a') } },
    grid: { vertLines: { color: ink('#7a9bb00b') }, horzLines: { color: ink('#7a9bb016') } }, rightPriceScale: { borderColor: ink('#91a9bd20') }, timeScale: { borderColor: ink('#91a9bd20') },
    crosshair: { vertLine: { color: ink('#9bb8ce55') }, horzLine: { color: ink('#9bb8ce55') } } };
}

/** Local canvas and actual source candles; no external scripts/frames or per-frame React updates. On daily ranges, dated
 * Memory records about the issuer (earnings, 8-K events, periodic reports, Memory articles) mark their bars; hovering a
 * marked bar lists them and clicking opens the record (adaptation plan §3.3). */
export type MarketChartRangeKey = ChartRange;
/** A chart inside the desk's chart tools (ChartDesk.tsx): the tools own the range, the comparison and the events, draw on
 * the open chart, and put the legend where the chart's own controls were. */
export interface MarketChartDesk { range: MarketChartRangeKey; compare: readonly string[]; showEvents: boolean; legend?: React.ReactNode; surface?: React.ReactNode; onState(state: ChartState | null): void; onCompare?(value:{chart:ChartState;key:string;lines:ComparedLine[]}|null): void }
export type ComparedLine = Omit<ComparisonLine,'points'> & { colour: string };
type Result = { chart:ChartState; key:string; lines:ComparisonLine[]; note:string };
const noLines: ComparisonLine[]=[];
const asSeries=(symbol:string,raw:Parameters<typeof chartData>[0],from:number,to:number,daily:boolean)=>{
  const check=chartData(raw,from,to);
  if (!check.rows.length) throw Error('This source returned no usable candles. '+(check.reason || ''));
  const evidence = priceEvidence(symbol, raw, check);
  const issue = measurementIssue(check.rows, evidence, daily, raw.instrumentType);
  return {symbol, rows: check.rows, evidence, issue};
};
const COMPARE_COLOURS = ['#9fd8e6', '#c9b98f', '#e58fb8', '#9fdc9a'];
export default memo(function MarketChart({ symbol,initialTimeRange,initialRange,onCoverage,desk }: { symbol: string;initialTimeRange?:InvestigationMarketContext['timeRange'];initialRange?:MarketChartRangeKey;onCoverage?(symbol:string,observed:boolean):void;desk?:MarketChartDesk }) {
  const [container,setContainer] = useState<HTMLDivElement|null>(null);
  const quote = useRef<HTMLSpanElement>(null), eventsBox = useRef<HTMLDivElement>(null);
  const [ownRange,setRange] = useState<ChartRange>(initialRange&&CHART_RANGES.includes(initialRange)?initialRange:'6M'), range=desk?.range||ownRange, [retry,setRetry]=useState(0), [status,setStatus]=useState('Loading source candles…');
  const [released,setReleased]=useState<string>();
  const suppliedKey=priceWindowKey(symbol,initialRange||'',initialTimeRange);
  const fixedRange=!desk&&released===suppliedKey?undefined:initialTimeRange;
  useEffect(() => { setReleased(undefined); }, [suppliedKey]);
  const [openedChart,setChartState]=useState<ChartState|null>(null), [ownEvents,setShowEvents]=useState(true), showEvents=desk?desk.showEvents:ownEvents, [eventCount,setEventCount]=useState(0);
  const [ownCompare,setCompare]=useState<string|null>(null), [match,setMatch]=useState<Result|null>(null);
  const compared=comparisonKey(symbol,desk?desk.compare:ownCompare?[ownCompare]:[]);
  const requestKey=priceWindowKey(symbol,range,fixedRange);
  const chartState=openedChart?.requestKey===requestKey && !isRetired(openedChart.chart) ? openedChart : null;
  const result=match && match.chart===chartState && match.key===compared ? match : null;
  const lines=result?.lines ?? noLines;
  const compareNote=result?.note ?? (chartState && compared ? 'Reading comparison…' : '');
  const deskRef=useRef(desk);deskRef.current=desk;
  const markersByTime = useRef(new Map<number, TimelineMarker[]>());
  const openWindow = useAppStore((state) => state.openWindow), openRef = useRef(openWindow); openRef.current = openWindow;
  const pin = useMemo<InvestigationMarketContext | undefined>(() => {
    if (!chartState) return;
    const context: InvestigationMarketContext = {
      kind: 'market', title: symbol + ' · price history', symbol,
      timeRange: {basis: 'observation', start: new Date(chartState.from*1000).toISOString(), end: new Date(chartState.to*1000).toISOString()},
    };
    if (investigationContextSchema.safeParse(context).success) return context;
    // Five years is outside the investigation time-range contract. Offer
    // the symbol explicitly, without making an invalid or shortened pin.
    return {kind: 'market', title: symbol + ' · instrument only', symbol};
  }, [chartState, symbol]);
  const forceRead = useRef(false);
  useEffect(()=>{
    if(!container)return;
    const control = new AbortController(); let chart: IChartApi | null = null, observer: ResizeObserver | null = null, resize=0;
    const timer=setTimeout(()=>{
      control.abort();setStatus('Chart source timed out. Retry when ready.');
    },15000);
    setStatus('Loading source candles…');
    if (quote.current) {
      quote.current.textContent = symbol;
      quote.current.removeAttribute('title');
      delete quote.current.parentElement!.dataset.sample;
      delete quote.current.parentElement!.dataset.source;
    }
    setChartState(null); deskRef.current?.onState(null); markersByTime.current = new Map();
    onCoverage?.(symbol,false);
    const request=chartWindow(range,fixedRange);
    if(!request){clearTimeout(timer);setStatus('Choose a valid time window with a completed minute.');return;}
    const {from,to,resolution}=request;
    const read = forceRead.current ? getCandles : chartCandles;
    forceRead.current = false;
    void Promise.all([import('lightweight-charts'),read(symbol,resolution,from,to,control.signal)]).then(([library,raw])=>{
      if(control.signal.aborted||!container)return;
      const {rows,evidence,issue}=asSeries(symbol,raw,from,to,resolution==='D');
      const priceFormat = priceLabels(rows);
      const tradingDate = priceCalendar(evidence.zone);
      const month = new Intl.DateTimeFormat(undefined, {month:'short', timeZone:evidence.zone});
      const dayTick = (time: Time, type: number) => {
        const date = tradingDate(Number(time));
        if (type === library.TickMarkType.Year) return date.slice(0, 4);
        if (type === library.TickMarkType.Month) return month.format(Number(time)*1000);
        return date.slice(-2);
      };
      const paint = chartPaint(library, shownLook(container.ownerDocument.documentElement), Boolean(deskRef.current));
      chart = library.createChart(container, {
        height: Math.max(140, container.clientHeight), width: container.clientWidth, ...paint,
        timeScale: {...paint.timeScale, timeVisible: resolution === '5', rightOffset: 4, fixLeftEdge: true,
          tickMarkFormatter: resolution === '5' ? localTime : dayTick},
        localization: {timeFormatter: resolution === '5' ? localDateTime : (time:Time) => tradingDate(Number(time))},
      });
      const candles=chart.addSeries(library.CandlestickSeries,{upColor:'#6fd6a0',downColor:'#f08a9b',wickUpColor:'#6fd6a0',wickDownColor:'#f08a9b',borderVisible:false,priceFormat});
      candles.setData(rows.map(({volume:_volume,...row})=>row));
      // Real-time minute last sales carry no volume; draw volume only when the source published it.
      if(raw.volumeAvailable!==false&&rows.some(row=>row.volume != null)){
        const volume=chart.addSeries(library.HistogramSeries,{priceFormat:{type:'volume'},priceScaleId:'volume',lastValueVisible:false,priceLineVisible:false});
        volume.priceScale().applyOptions({scaleMargins:{top:.85,bottom:0}});
        volume.setData(rows.map(row=>row.volume == null ? {time:row.time} : ({time:row.time,value:row.volume,color:row.close>=row.open?'#6fd6a040':'#f08a9b40'})));
      }
      // A desk pane already has the symbol in its title.
      const sourceLabel=deskRef.current?raw.source||'price history':`${symbol} · ${raw.source||'price history'}`;
      if (quote.current) {
        // Reserve room for the longest observed readout. Crossing bars or
        // leaving the chart must not push a wrapping toolbar into the plot.
        quote.current.parentElement!.dataset.sample = rows.reduce((longest, row) => {
          const text = quoteText(row);
          return text.length > longest.length ? text : longest;
        }, '');
        quote.current.parentElement!.dataset.source = sourceLabel;
        quote.current.textContent = sourceLabel;
      }
      quote.current?.setAttribute('title',[raw.source,raw.note].filter(Boolean).join('. '));
      chart.timeScale().fitContent();
      let shownEvents: TimelineMarker[] | undefined;
      let axisLabel = true;
      chart.subscribeCrosshairMove(event=>{
        // The hovered bar's values while the pointer is on a bar; the source again when it leaves, so an old bar's close
        // never sits beside the current quote.
        const row = event.seriesData.get(candles);
        const hovered = row && 'close' in row ? row : null;
        const text = hovered ? quoteText(hovered) : sourceLabel;
        // A magnet label sitting on the latest price would hide both. Keep
        // the last mark and the full hover readout, including on tiny prices.
        const at = hovered && candles.priceToCoordinate(hovered.close);
        const last = hovered && candles.priceToCoordinate(rows[rows.length - 1].close);
        const visible = at == null || last == null || Math.abs(at - last) > 17;
        if (chart && visible !== axisLabel) {
          axisLabel = visible;
          chart.applyOptions({crosshair:{horzLine:{labelVisible:visible}}});
        }
        if (quote.current && quote.current.textContent !== text) quote.current.textContent = text;
        const box=eventsBox.current, list=event.time!==undefined?markersByTime.current.get(Number(event.time)):undefined;
        if (!box || (list === shownEvents && box.hidden === !list)) return;
        shownEvents = list;
        box.replaceChildren();
        if (!list?.length) { box.hidden = true; return; }
        const head = document.createElement('strong');
        const session = tradingDate(Number(event.time));
        head.textContent = session;
        box.append(head);
        const ranked = [...list].sort((a,b) => RANK[a.kind] - RANK[b.kind]);
        const hint = document.createElement('small');
        hint.textContent = 'Click to open in Unified Files';
        const more = document.createElement('small');
        box.append(more, hint);
        box.hidden = false;
        // Keep the callout inside this plot. Preserve the record's original
        // date when a weekend filing is attached to the next trading bar.
        const limit = container.clientHeight - 16;
        for (const [index, item] of ranked.slice(0,4).entries()) {
          const line = document.createElement('span');
          line.dataset.kind = item.kind;
          line.textContent = [item.date !== session && item.date, KIND_LABEL[item.kind], item.label].filter(Boolean).join(' · ');
          box.insertBefore(line, more);
          more.textContent = index + 1 < list.length ? (list.length - index - 1) + ' more' : '';
          if (box.offsetHeight <= limit) continue;
          line.remove();
          more.textContent = index ? (list.length - index) + ' more' :
            KIND_LABEL[item.kind] + (list.length > 1 ? ' and ' + (list.length - 1) + ' more' : '');
          break;
        }
        if (!more.textContent) more.remove();
      });
      chart.subscribeClick(event=>{
        const list=event.time!==undefined?markersByTime.current.get(Number(event.time)):undefined;
        const first=list?[...list].sort((a,b)=>RANK[a.kind]-RANK[b.kind])[0]:undefined;
        if(first)openRef.current('files','Unified Files',{objectId:first.objectId});
      });
      // A chart opened while its box was still narrow kept that narrow drawing at the left when the box grew (owner, 19 Dec 2026).
      // Until the operator pans or zooms, the whole range is fitted to the new width; after that their view is kept.
      keepPageScrolling(container,control.signal);
      let moved=false;const own=(event:Event)=>{if(event.type!=='wheel'||(event as WheelEvent).ctrlKey||Math.abs((event as WheelEvent).deltaX)>Math.abs((event as WheelEvent).deltaY))moved=true;};
      container.addEventListener('wheel',own,{passive:true,signal:control.signal});container.addEventListener('pointerdown',own,{signal:control.signal});
      observer=new ResizeObserver(()=>{if(resize)cancelAnimationFrame(resize);resize=requestAnimationFrame(()=>{resize=0;if(chart&&container?.clientWidth){const visible=chart.timeScale().getVisibleLogicalRange();chart.resize(container.clientWidth,Math.max(140,container.clientHeight));if(!moved)chart.timeScale().fitContent();else if(visible)chart.timeScale().setVisibleLogicalRange(visible);}});});observer.observe(container);
      setStatus('');
      const opened:ChartState={requestKey,symbol,evidence,measurementIssue:issue,library,chart,candles,
        sourceRead:{endpoint:marketChartEndpoint(symbol,resolution,from,to),data:raw,window:{symbol,resolution,from,to}},times:rows.map(row=>row.time),closes:rows.map(row=>row.close),rows:rows.map(row=>({...row,volume:raw.volumeAvailable===false?null:row.volume})),from,to,daily:resolution==='D',source:raw.source||'price history'};
      setChartState(opened);deskRef.current?.onState(opened);
      onCoverage?.(symbol,true);
    }).catch(error=>{if(!control.signal.aborted)setStatus(error instanceof Error?error.message:'Chart unavailable.');}).finally(()=>clearTimeout(timer));
    return()=>{clearTimeout(timer);control.abort();observer?.disconnect();if(resize)cancelAnimationFrame(resize);if(chart)retireChart(chart);};
  },[container,symbol,range,retry,fixedRange?.start,fixedRange?.end,onCoverage]);
  // A change of look repaints the ground and lines of the chart that is open; it does not read the candles again.
  const look=useAppLook();
  useEffect(()=>{if(chartState&&!isRetired(chartState.chart))chartState.chart.applyOptions(chartPaint(chartState.library,look,Boolean(deskRef.current)));},[look,chartState]);
  // The acquisition owner is independent of paint. Theme changes never send
  // another provider request. A failed peer cannot remove the primary chart.
  useEffect(()=>{
    setMatch(null);
    deskRef.current?.onCompare?.(null);
    if (!chartState || !compared || isRetired(chartState.chart)) return;
    const others=compared.split(' ');
    const finish=(note:string,lines:ComparisonLine[]=[])=>setMatch({chart:chartState,key:compared,lines,note});
    if (chartState.measurementIssue) { finish(chartState.measurementIssue + '. Comparison unavailable.'); return; }
    if (!chartState.daily) { finish('Choose a daily range to compare prices.'); return; }
    const control=new AbortController(), {from,to}=chartState;
    const peerSignal=AbortSignal.any([control.signal,AbortSignal.timeout(15000)]);
    void Promise.allSettled(others.map(async other=>
      asSeries(other,await chartCandles(other,'D',from,to,peerSignal),from,to,true)
    )).then(results=>{
      if (control.signal.aborted || isRetired(chartState.chart)) return;
      const peers:PriceSeries[]=[], missing:string[]=[];
      results.forEach((row,i)=>row.status==='fulfilled' && !row.value.issue ? peers.push(row.value) : missing.push(others[i]));
      const matched=comparePrices(chartState,peers);
      const suffix=missing.length ? 'Unavailable · '+missing.join(', ') : '';
      if (!matched) {
        finish([peers.length ? 'Fewer than two shared dates.' : '',suffix].filter(Boolean).join(' '));
        return;
      }
      const lines=matched.lines, first=lines[0];
      const excluded=matched.excluded.length ? 'Unmatched · '+matched.excluded.join(', ') : '';
      const note=lines.map(item=>item.symbol+' '+chartPercent(item.percent)).join(' · ')+
        ' since '+first.since+' through '+first.through+' · '+first.shared+' shared dates';
      finish([note,excluded,suffix].filter(Boolean).join(' · '),lines);
    }).catch(()=>{if(!control.signal.aborted && !isRetired(chartState.chart)) finish('Could not align these observations.');});
    return ()=>control.abort();
  },[chartState,compared]);

  useEffect(()=>{
    if(!result || !chartState || isRetired(chartState.chart)) return;
    const added:Array<ISeriesApi<'Line'>>=[], {chart,library}=chartState;
    const comparedLines=lines.map(({points,...row},i)=>{
      const colour=lookColour(COMPARE_COLOURS[i],'ink',look);
      const line=chart.addSeries(library.LineSeries,{priceScaleId:'left',color:colour,lineWidth:2,
        priceFormat:{
          type:'custom' as const, minMove:1e-8,
          // Array.map supplies the index as the second argument. It is never a precision.
          formatter:(value: number) => chartPercent(value),
          tickmarksFormatter:(ticks: number[]) => {
            const step = ticks.length > 1 ? Math.abs(ticks[1]-ticks[0]) : 0;
            const places = step ? Math.max(1, Math.min(8, Math.ceil(-Math.log10(step)))) : 1;
            return ticks.map(value => lines.some(line => Math.abs(value-line.percent) < step*0.5)
              ? '' : chartPercent(Math.abs(value) < step * 1e-8 ? 0 : value, places));
          },
        },lastValueVisible:true,priceLineVisible:false});
      line.setData(points.map(point=>({time:point.time as UTCTimestamp,value:point.value})));
      added.push(line);
      return {...row,colour};
    });
    if (added.length) chart.priceScale('left').applyOptions({visible:true,borderColor:'#7a9bb026'});
    deskRef.current?.onCompare?.({chart:chartState,key:compared,lines:comparedLines});
    return ()=>{
      if(isRetired(chart)||!added.length) return;
      for(const line of added) chart.removeSeries(line);
      chart.priceScale('left').applyOptions({visible:false});
    };
  },[chartState,compared,result,lines,look]);

  // Memory markers: read once per chart, on daily ranges only (an 8-K accepted after the close has no intraday bar).
  useEffect(()=>{
    if(!chartState?.daily || !showEvents || isRetired(chartState.chart)){setEventCount(0);return;}
    const control=new AbortController(); let plugin: ISeriesMarkersPluginApi<Time>|null=null;
    const sessionDay=priceCalendar(chartState.evidence.zone);
    const days=chartState.times.map(sessionDay);
    const signal = AbortSignal.any([control.signal, AbortSignal.timeout(15_000)]);
    void getIssuerTimeline(symbol,sessionDay(timelineStart(chartState.from,chartState.to)),sessionDay(chartState.to),signal).then(markers=>{
      if(control.signal.aborted||isRetired(chartState.chart))return;
      const byTime=new Map<number,TimelineMarker[]>();
      for(const marker of markers){
        // A record dated on a weekend or holiday marks the next trading day's bar.
        const index=firstSession(days,marker.date); if(index<0)continue;
        const time=chartState.times[index]; const same=byTime.get(time); if(same) same.push(marker); else byTime.set(time,[marker]);
      }
      markersByTime.current=showEvents?byTime:new Map();
      setEventCount(byTime.size);
      plugin=chartState.library.createSeriesMarkers(chartState.candles,showEvents?seriesMarkers(byTime):[]);
    }).catch(()=>{if(!control.signal.aborted)setEventCount(0);});
    return()=>{control.abort();if(!isRetired(chartState.chart))plugin?.detach();markersByTime.current=new Map();if(eventsBox.current)eventsBox.current.hidden=true;};
  },[chartState,symbol,showEvents]);
  return <section className="native-market-chart" data-desk={desk ? '' : undefined} aria-label={symbol + ' price and volume chart'}>
    <header>
      {desk?.legend}
      <span className="native-market-chart-readout"><span ref={quote}>{desk ? '' : symbol + ' · source price history'}</span></span>
      {!desk && <nav aria-label="Chart range">
        <div>
          {fixedRange && <span>Pinned range</span>}
          {chartState?.daily && (eventCount > 0 || !showEvents) &&
            <button type="button" data-kind="layer" aria-pressed={showEvents}
              title="Earnings, 8-K events, periodic reports and Memory articles about the issuer"
              onClick={() => setShowEvents(value => !value)}>Events</button>}
          {COMPARE.filter(value => value !== symbol).map(value => <button type="button" key={value} data-kind="layer"
            disabled={Boolean(chartState && !chartState.daily)} aria-pressed={ownCompare === value}
            title={chartState && !chartState.daily ? 'Choose a daily range to compare' : 'Compare ' + symbol + ' with ' + value + ' from the first shared day'}
            onClick={() => setCompare(current => current === value ? null : value)}>vs {value}</button>)}
        </div>
        <div>
          {CHART_RANGES.map(value => <button type="button" key={value} aria-pressed={!fixedRange && range === value}
            onClick={() => { setReleased(suppliedKey); setRange(value); }}>{value}</button>)}
        </div>
      </nav>}
    </header>
    {compared && compareNote && <p className="native-market-chart-compare" role="status">
      {!desk && lines.length > 0 && <><i data-series="own"/><i data-series="other"/></>}{compareNote}
    </p>}
    <div className="native-market-chart-plot">
      <div ref={setContainer} className="native-market-chart-canvas"/>
      <div ref={eventsBox} className="native-market-chart-events" hidden aria-live="polite"/>
      {desk?.surface}
      {status && <div className="native-market-chart-status" role="status">
        <span>{status}</span>
        {!status.startsWith('Loading') && <button type="button" onClick={() => { forceRead.current = true; setRetry(value => value + 1); }}>Retry source</button>}
      </div>}
    </div>
    <footer>
      {chartState && <ChartEvidence state={chartState} lines={lines} colours={COMPARE_COLOURS} events={showEvents}/>}
      {chartState?.daily && showEvents && eventCount > 0 && <span className="native-market-chart-legend" aria-label="Marker legend">
        <span><i data-kind="earnings"/>Earnings</span><span><i data-kind="event"/>8-K event</span>
        <span><i data-kind="report"/>Report</span><span><i data-kind="news"/>Memory news</span>
      </span>}
      {pin && <div className="native-market-chart-pin">
        {!pin.timeRange && <span>Symbol only. Choose 1Y or less to pin dates.</span>}
        <InvestigationPin context={pin}/>
      </div>}
      <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer"
        title="TradingView Lightweight Charts™ · Copyright (с) 2025 TradingView, Inc.">TradingView Lightweight Charts™ · © 2025 TradingView, Inc.</a>
    </footer>
  </section>;
});
