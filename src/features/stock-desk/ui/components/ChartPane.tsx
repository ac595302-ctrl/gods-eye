import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { MAX_NOTE, pointsNeeded, type ChartDrawing, type DrawingKind, type DrawingPoint } from '../../shared/chartDrawings';
import type { IndicatorBar } from '../../shared/chartIndicators';
import { lookColour } from '../../../../platform/theme/appLook';
import { useAppLook } from '../../../../platform/theme/useAppLook';
import type { InvestigationMarketContext } from '../../../../shared/investigationContext';
import { priceCalendar, priceEvidence, type PriceEvidence } from '../../shared/priceComparison';
import { chartCandles } from '../lib/api';
import { chartData, measurementIssue } from '../lib/chartCandles';
import { DrawingLayer, type DrawingPaint } from '../lib/chartDrawingLayer';
import { drawIndicators, indicatorReadings, planIndicators, type IndicatorReading } from '../lib/chartIndicatorLayer';
import { warmUpDays, type ChartSetup } from '../lib/chartSetup';
import { chartSnapshot, type ChartSnapshot } from '../lib/chartSnapshot';
import { chartPercent, isRetired, priceWindowKey, comparisonKey, type ChartState } from '../lib/chartState';
import type { ChartDrawingStore } from '../lib/useChartDrawings';
import MarketChart, { type ComparedLine, type MarketChartDesk } from './MarketChart';

type History = { chart:ChartState; days:number; bars:IndicatorBar[]; evidence?:PriceEvidence };
const emptyBars: IndicatorBar[]=[];
const emptyLines: ComparedLine[]=[];
/** Reuse the chart's bounded cache and shared requests. A partially returned
 * warm-up may not silently bridge gaps in a moving average. */
async function earlierBars(chart:ChartState, days: number, signal: AbortSignal):Promise<History> {
  const to = chart.rows[0].time-1, from = to-days*86_400;
  const raw = await chartCandles(chart.symbol,'D',from,to,signal);
  const check=chartData(raw,from,to);
  const evidence=priceEvidence(chart.symbol,raw,check);
  if (check.reason || measurementIssue([...check.rows, chart.rows[0]], evidence, true, raw.instrumentType) ||
      evidence.zone !== chart.evidence.zone || evidence.inferredZone !== chart.evidence.inferredZone ||
      evidence.exchange !== chart.evidence.exchange || evidence.source !== chart.evidence.source ||
      raw.instrumentType !== chart.sourceRead?.data.instrumentType ||
      evidence.currency!==chart.evidence.currency || evidence.adjustment!==chart.evidence.adjustment) throw Error('Unavailable prior bars.');
  return {chart,days,bars:check.rows,evidence};
}
const sameSpot = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y) < 4;

export interface ChartPaneProps {
  symbol: string; setup: ChartSetup; compare: readonly string[]; store: ChartDrawingStore; tool: DrawingKind | null; selected: string | null;
  initialTimeRange?: InvestigationMarketContext['timeRange']; title?: ReactNode; showLegend: boolean;
  onToolDone(): void; onSelect(id: string | null): void; onCoverage?(symbol: string, observed: boolean): void;
  onReadings?(readings: IndicatorReading[], compared: ComparedLine[]): void; onSnapshot?(snapshot: ChartSnapshot | null): void;
}
/** One price chart with the desk's indicators, comparison and drawings on it. The candles stay the chart's own. */
export function ChartPane({ symbol, setup, compare, store, tool, selected, initialTimeRange, title, showLegend, onToolDone, onSelect, onCoverage, onReadings, onSnapshot }: ChartPaneProps) {
  const root = useRef<HTMLDivElement>(null), layer = useRef<DrawingLayer | null>(null), draft = useRef<ChartDrawing | null>(null), press = useRef<{ x: number; y: number } | null>(null);
  const [loaded,setState]=useState<ChartState|null>(null), [prior,setPrior]=useState<History|null>(null);
  const [peers,setPeers]=useState<{chart:ChartState;key:string;lines:ComparedLine[]}|null>(null);
  const state=loaded?.requestKey===priceWindowKey(symbol,setup.range,initialTimeRange) && !isRetired(loaded.chart) ? loaded : null;
  const peerKey=comparisonKey(symbol,compare);
  const currentPeers=peers && peers.chart===state && peers.key===peerKey ? peers : null;
  const compared=currentPeers?.lines ?? emptyLines;
  const [note, setNote] = useState<{ drawing: ChartDrawing; x: number; y: number; fresh: boolean } | null>(null), [noteText, setNoteText] = useState('');
  const look = useAppLook(), days = warmUpDays(setup);
  const paint = useMemo<DrawingPaint>(() => ({ ink: lookColour('#d4e4f8', 'ink', look), fill: look === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(140,190,255,0.09)', label: look === 'dark' ? '#f1f1ef' : '#dceaff', labelInk: look === 'dark' ? '#111112' : '#0a1a30', font: '500 11.5px system-ui, -apple-system, sans-serif' }), [look]);

  useEffect(()=>{
    setPrior(null);
    if (!state?.daily || !days || state.measurementIssue) return;
    const owner = new AbortController();
    void earlierBars(state,days,AbortSignal.any([owner.signal, AbortSignal.timeout(15_000)])).then(next=>{
      if(!owner.signal.aborted) setPrior(next);
    }).catch(()=>{ if (!owner.signal.aborted) setPrior({chart:state,days,bars:[]}); });
    return ()=>owner.abort();
  },[state,days]);
  const warm = prior && prior.chart===state && prior.days===days ? prior : null;
  const history=warm?.bars ?? emptyBars;
  const waiting = state?.daily && days && !state.measurementIssue && !warm;
  const ready = state && !waiting && (!peerKey || currentPeers);
  const plans = useMemo(() => state && !waiting ? planIndicators(
    state.rows, history, setup, state.daily, colour => lookColour(colour, 'ink', look),
    priceCalendar(state.evidence.zone), state.measurementIssue,
  ) : [], [state, waiting, history, setup, look]);
  const readings = useMemo(() => indicatorReadings(plans), [plans]);
  // A range change removes the old chart before this runs again with it.
  useEffect(() => state && plans.length && !isRetired(state.chart) ? drawIndicators(state, plans, look) : undefined, [state, plans, look]);

  const mine = useMemo(() => store.drawings.filter((item) => item.symbol === symbol), [store.drawings, symbol]);
  useEffect(() => {
    if (!state) return;
    const own = new DrawingLayer(state, paint);
    state.candles.attachPrimitive(own); layer.current = own;
    return () => { if (layer.current === own) layer.current = null; if (!isRetired(state.chart)) state.candles.detachPrimitive(own); };
    // The paint reaches an open layer through `show`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  const redraw = useCallback((list: readonly ChartDrawing[] = mine) => layer.current?.show(list, selected, draft.current, paint), [mine, selected, paint]);
  useEffect(() => { redraw(); }, [redraw, state]);
  useEffect(() => { draft.current = null; press.current = null; setNote(null); redraw(); }, [tool, symbol]); // eslint-disable-line react-hooks/exhaustive-deps

  const reportRange=initialTimeRange?'pinned':setup.range;
  const report = useRef({ onReadings, onSnapshot }); report.current = { onReadings, onSnapshot };
  useEffect(() => { report.current.onReadings?.(readings, compared); }, [readings, compared]);
  useEffect(() => {
    report.current.onSnapshot?.(state && ready && !isRetired(state.chart)
      ? chartSnapshot(symbol, reportRange, state, readings, compared, mine, {peerKey,prior:warm?.evidence,priorBars:history.length}) : null);
  }, [symbol, reportRange, state, readings, compared, mine, peerKey, warm, history, ready]);

  /** The pointer's place in the price pane; null over another pane or the axis. */
  const spotOf = (event: { clientX: number; clientY: number }) => {
    if (!state || isRetired(state.chart)) return null;
    const box = state.chart.chartElement().getBoundingClientRect(), left = state.chart.priceScale('left').width();
    const scale = box.width ? state.chart.chartElement().offsetWidth / box.width : 1, x = (event.clientX - box.left) * scale - left, y = (event.clientY - box.top) * scale;
    return x < 0 || x > state.chart.timeScale().width() || y < 0 || y > state.chart.panes()[0].getHeight() ? null : { x, y };
  };
  const fresh = (kind: DrawingKind, points: DrawingPoint[]): ChartDrawing => ({ id: crypto.randomUUID(), symbol, kind, points, createdAt: new Date().toISOString() });
  const place = (drawing: ChartDrawing) => { draft.current = null; store.add(drawing); onToolDone(); };
  const askNote = (drawing: ChartDrawing, x: number, y: number, isFresh: boolean) => { setNoteText(drawing.text || ''); setNote({ drawing, x, y, fresh: isFresh }); };

  const drawDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const spot = spotOf(event), point = spot && layer.current?.point(spot);
    if (!tool || !spot || !point || event.button) return;
    event.preventDefault();
    if (tool === 'note' && root.current) {
      const box = root.current.getBoundingClientRect();
      askNote(fresh('note', [point]), event.clientX - box.left, event.clientY - box.top, true);
      return;
    }
    if (pointsNeeded(tool) === 1) { place(fresh(tool, [point])); return; }
    if (draft.current) { place({ ...draft.current, points: [draft.current.points[0], point] }); return; }
    draft.current = fresh(tool, [point, point]); press.current = spot;
    event.currentTarget.setPointerCapture(event.pointerId); redraw();
  };
  const drawMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const spot = draft.current && spotOf(event), point = spot && layer.current?.point(spot);
    if (!draft.current || !point) return;
    draft.current = { ...draft.current, points: [draft.current.points[0], point] }; redraw();
  };
  // A press and drag draws in one move; a short press waits for a second press at the end point.
  const drawUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const spot = spotOf(event), from = press.current;
    press.current = null;
    if (draft.current && from && spot && !sameSpot(from, spot)) place(draft.current);
  };

  // Without a tool: a press on a drawing takes hold of it; anywhere else the chart pans as always.
  const holdDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (tool || note || event.button || !state) return;
    const spot = spotOf(event), hit = spot && layer.current?.hit(spot);
    if (!spot || !hit) { if (selected && spot) onSelect(null); return; }
    onSelect(hit.drawing.id);
    const page = event.currentTarget.ownerDocument, owner = new AbortController(), start = hit.drawing.points.map((point) => layer.current!.spot(point)!);
    let moved: ChartDrawing | null = null;
    state.chart.applyOptions({ handleScroll: { pressedMouseMove: false, horzTouchDrag: false, vertTouchDrag: false } });
    page.addEventListener('pointermove', (move) => {
      const now = spotOf(move);
      if (!now || (!moved && sameSpot(spot, now))) return;
      const points = start.map((origin, index) => hit.handle === null ? layer.current?.point({ x: origin.x + now.x - spot.x, y: origin.y + now.y - spot.y }) : index === hit.handle ? layer.current?.point(now) : hit.drawing.points[index]);
      if (points.some((point) => !point)) return;
      moved = { ...hit.drawing, points: points as DrawingPoint[] };
      redraw(mine.map((item) => item.id === moved!.id ? moved! : item));
    }, { signal: owner.signal });
    const finish = () => { owner.abort(); if (!isRetired(state.chart)) state.chart.applyOptions({ handleScroll: true }); if (moved) store.update(moved); };
    page.addEventListener('pointerup', finish, { signal: owner.signal }); page.addEventListener('pointercancel', finish, { signal: owner.signal });
  };
  const openNote = (event: React.MouseEvent<HTMLDivElement>) => {
    const spot = !tool && spotOf(event), hit = spot && layer.current?.hit(spot);
    if (hit?.drawing.kind !== 'note' || !root.current) return;
    const box = root.current.getBoundingClientRect(); askNote(hit.drawing, event.clientX - box.left, event.clientY - box.top, false);
  };
  const saveNote = (event: FormEvent) => {
    event.preventDefault();
    const text = noteText.trim().slice(0, MAX_NOTE);
    if (!note || !text) return;
    if (note.fresh) place({ ...note.drawing, text }); else store.update({ ...note.drawing, text });
    setNote(null);
  };

  const legend = <>{title}{showLegend && <ul className="desk-chart-legend" aria-label="Indicators on this chart">
    {state?.measurementIssue && readings.length > 0 ? <li>{state.measurementIssue}. Indicators unavailable.</li>
      : readings.map(item => <li key={item.id}>
        <i style={{background: item.colour}} aria-hidden="true"/>{item.name}
        {item.value == null ? <small>{item.note}</small> : <b title={String(item.value)}>
          {item.unit === 'index' ? item.value.toFixed(1) : String(Number(item.value.toPrecision(9)))}
        </b>}
      </li>)}
    {compared.map(line => <li key={line.symbol}><i style={{background: line.colour}} aria-hidden="true"/>
      {line.symbol}<b>{chartPercent(line.percent)}</b>
    </li>)}
  </ul>}</>;
  const desk: MarketChartDesk = { range: setup.range, compare, showEvents: setup.events, legend, onState: setState, onCompare: setPeers,
    surface: tool && state && <div className="desk-chart-surface" aria-hidden="true" onPointerDown={drawDown} onPointerMove={drawMove} onPointerUp={drawUp} />,
  };
  return <div ref={root} className="desk-chart-pane" data-tool={tool || undefined} onPointerDownCapture={holdDown} onDoubleClick={openNote}>
    <MarketChart symbol={symbol} initialTimeRange={initialTimeRange} onCoverage={onCoverage} desk={desk} />
    {note && <form className="desk-chart-note ge-field" style={{ left: `clamp(8px, ${note.x}px, calc(100% - 290px))`, top: `clamp(44px, ${note.y}px, calc(100% - 60px))` }} onSubmit={saveNote} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setNote(null); if (note.fresh) onToolDone(); } }}>
      <input autoFocus value={noteText} onChange={(event) => setNoteText(event.target.value)} maxLength={MAX_NOTE} aria-label="Note on the chart" placeholder="Write the note" /><button type="submit" className="ge-btn ge-btn-small" disabled={!noteText.trim()}>Save</button>
    </form>}
  </div>;
}
