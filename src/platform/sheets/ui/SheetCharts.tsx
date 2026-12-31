import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { X } from 'lucide-react';
import DatasetChart from '../../../features/ask-ai/ui/research/DatasetChart';
import type { DatasetViewAnswer, DatasetViewColumn } from '../../datasets/shared/datasetView';
import type { SheetSession } from '../client/sheetSession';
import { SHEET_CHART_LIMITS, SHEET_CHART_SIZE, sheetChartData, type ChartCells, type SheetChart, type SheetChartData } from '../shared/sheetCharts';
import { cellAddress, storedToScalar, type SheetData } from '../shared/sheetDocument';
import { lineStyle } from '../shared/sheetOps';
import type { SheetViewport } from './sheetPaint';

/**
 * The charts on the open sheet (F-407 C4): each one sits over the cells at its corner, scrolls with them, and draws the
 * values of its block of cells as the sheet computes them now. A person moves one by its title bar, resizes it from its
 * corner, and removes it with its button or the Delete key; each change is one undo step. Charts out of view are not drawn.
 */

type Chart = NonNullable<DatasetViewAnswer['chart']>;
type Drag = { id: string; kind: 'move' | 'size'; x: number; y: number; dx: number; dy: number };

const HEAD = 30;
/** Kinds this layer draws in another form, said on the chart (the file keeps the kind it came with). */
const SHOWN_AS: Partial<Record<SheetChart['kind'], string>> = { pie: 'A pie chart, drawn here as bars.', area: 'An area chart, drawn here as a line.' };
const column = (name: string, type: string, role: string): DatasetViewColumn => ({ id: name, name, type, role });

/** The sheet's values in the form the shared chart draws: one line (or bar group) per series, in the cells' order. */
function chartView(chart: SheetChart, data: SheetChartData): Chart {
  return {
    kind: chart.kind === 'bar' || chart.kind === 'pie' ? 'bar' : 'line',
    aggregate: 'last',
    x: column(data.xName || 'Label', 'text', 'category'),
    y: column(data.series.length === 1 ? data.series[0].name : 'Value', 'number', 'measure'),
    ...(data.series.length > 1 ? { series: column('Series', 'text', 'category') } : {}),
    xKind: 'category',
    lines: data.series.map(series => ({
      name: series.name,
      points: data.categories.flatMap((x, index) => { const y = series.values[index]; return y === null || y === undefined ? [] : [{ x, y, rows: 1 }]; }),
    })),
    hiddenSeries: data.hiddenSeries,
    hiddenCategories: data.moreRows,
    skippedRows: data.skippedRows,
  };
}

export default function SheetCharts({ session, sheet, version, view, zoom, width, height, scroller, onRelease }: {
  session: SheetSession;
  sheet: SheetData;
  /** The session's version: values are read again only when it changes, never while scrolling. */
  version: number;
  view: SheetViewport;
  zoom: number;
  width: number;
  height: number;
  /** The grid's scroller: a wheel over a chart scrolls (or with Ctrl, zooms) the sheet, as over the cells. */
  scroller: RefObject<HTMLDivElement | null>;
  /** Gives the keyboard back to the grid, after a chart is removed. */
  onRelease: () => void;
}) {
  const layer = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const element = layer.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      const target = scroller.current;
      if (!target) return;
      event.preventDefault();
      if (event.ctrlKey) {
        // The grid's own handler zooms; a copy of the event reaches it in the grid's window.
        const Wheel = target.ownerDocument.defaultView?.WheelEvent;
        if (Wheel) target.dispatchEvent(new Wheel('wheel', { deltaX: event.deltaX, deltaY: event.deltaY, deltaMode: event.deltaMode, ctrlKey: true, clientX: event.clientX, clientY: event.clientY, cancelable: true }));
        return;
      }
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? target.clientHeight : 1;
      target.scrollBy({ left: event.deltaX * unit, top: event.deltaY * unit });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [scroller]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const charts = useMemo(() => (sheet.charts ?? []).slice(0, SHEET_CHART_LIMITS.charts), [sheet.charts]);

  const drawn = useMemo(() => {
    const doc = session.doc;
    const cells: ChartCells = {
      get(name, row, col) {
        const data = doc.sheets.find(item => item.name === name);
        if (!data) return { value: null };
        const style = data.cells[cellAddress(row, col)]?.s ?? lineStyle(data, row, col);
        return { value: storedToScalar(session.value(data.id, row, col)), format: style ? doc.styles[style]?.numFmt : undefined };
      },
    };
    return new Map(charts.map(chart => {
      const data = sheetChartData(cells, doc, chart, sheet.name);
      return [chart.id, { data, view: chartView(chart, data) }] as const;
    }));
    // Read again when the workbook or its results change (the version), or the charts do.
  }, [session, charts, sheet.name, version]);

  // Changes keep every chart of the sheet, also those past the number drawn.
  const all = sheet.charts ?? [];
  const change = (next: SheetChart[], label: string) => {
    session.apply({ label, cells: [], sheets: [{ sheet: sheet.id, before: { charts: sheet.charts }, after: { charts: next.length ? next : undefined } }] });
  };
  const remove = (chart: SheetChart) => { change(all.filter(item => item.id !== chart.id), `Remove the chart “${chart.title}”`); onRelease(); };

  const start = (event: PointerEvent<HTMLElement>, chart: SheetChart, kind: Drag['kind']) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ id: chart.id, kind, x: event.clientX, y: event.clientY, dx: 0, dy: 0 });
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    setDrag({ ...drag, dx: event.clientX - drag.x, dy: event.clientY - drag.y });
  };
  const end = (event: PointerEvent<HTMLElement>, chart: SheetChart, box: { x: number; y: number; w: number; h: number }) => {
    if (!drag || drag.id !== chart.id) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setDrag(null);
    if (Math.abs(drag.dx) < 3 && Math.abs(drag.dy) < 3) return;
    if (drag.kind === 'move') {
      const at = view.hit(box.x + drag.dx + 1, box.y + drag.dy + 1);
      const anchor = { row: Math.max(0, at.row), column: Math.max(0, at.column) };
      if (anchor.row === chart.anchor?.row && anchor.column === chart.anchor?.column) return;
      change(all.map(item => item.id === chart.id ? { ...item, anchor } : item), `Move the chart “${chart.title}”`);
    } else {
      const size = {
        width: Math.round(Math.min(SHEET_CHART_SIZE.maxWidth, Math.max(SHEET_CHART_SIZE.minWidth, (box.w + drag.dx) / zoom))),
        height: Math.round(Math.min(SHEET_CHART_SIZE.maxHeight, Math.max(SHEET_CHART_SIZE.minHeight, (box.h + drag.dy) / zoom))),
      };
      change(all.map(item => item.id === chart.id ? { ...item, size } : item), `Resize the chart “${chart.title}”`);
    }
  };
  // The keyboard moves a chart by one cell (or resizes it with Shift) and removes it with Delete.
  const keys = (event: KeyboardEvent<HTMLElement>, chart: SheetChart) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove(chart); return; }
    if (event.key === 'Escape') { event.preventDefault(); onRelease(); return; }
    const step = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key];
    if (!step) return;
    event.preventDefault();
    if (event.shiftKey) {
      const size = chart.size ?? { width: SHEET_CHART_SIZE.width, height: SHEET_CHART_SIZE.height };
      const next = {
        width: Math.min(SHEET_CHART_SIZE.maxWidth, Math.max(SHEET_CHART_SIZE.minWidth, size.width + step[0] * 40)),
        height: Math.min(SHEET_CHART_SIZE.maxHeight, Math.max(SHEET_CHART_SIZE.minHeight, size.height + step[1] * 40)),
      };
      change(all.map(item => item.id === chart.id ? { ...item, size: next } : item), `Resize the chart “${chart.title}”`);
    } else {
      const anchor = { row: Math.max(0, (chart.anchor?.row ?? 0) + step[1]), column: Math.max(0, (chart.anchor?.column ?? 0) + step[0]) };
      change(all.map(item => item.id === chart.id ? { ...item, anchor } : item), `Move the chart “${chart.title}”`);
    }
  };

  return (
    <div ref={layer} className="ge-sheet-charts" style={{ clipPath: `inset(${view.headerHeight}px 0 0 ${view.headerWidth}px)` }}>
      {charts.map(chart => {
        const anchor = chart.anchor ?? { row: 0, column: 0 };
        const corner = view.rect({ top: anchor.row, left: anchor.column, bottom: anchor.row, right: anchor.column });
        const size = chart.size ?? { width: SHEET_CHART_SIZE.width, height: SHEET_CHART_SIZE.height };
        const box = { x: corner.x, y: corner.y, w: size.width * zoom, h: size.height * zoom };
        const moving = drag?.id === chart.id ? drag : null;
        const left = box.x + (moving?.kind === 'move' ? moving.dx : 0), top = box.y + (moving?.kind === 'move' ? moving.dy : 0);
        const w = Math.max(SHEET_CHART_SIZE.minWidth * zoom, box.w + (moving?.kind === 'size' ? moving.dx : 0));
        const h = Math.max(SHEET_CHART_SIZE.minHeight * zoom, box.h + (moving?.kind === 'size' ? moving.dy : 0));
        // Out of view: not drawn (it reads nothing more either; its values were read with the others).
        if (!moving && (left > width || top > height || left + w < view.headerWidth || top + h < view.headerHeight)) return null;
        const shown = drawn.get(chart.id);
        const plot = Math.max(120, h - HEAD - 18 - (shown && shown.view.lines.length > 1 ? 26 : 0) - (SHOWN_AS[chart.kind] ? 20 : 0));
        return (
          <figure
            key={chart.id}
            className="ge-sheet-chart"
            data-moving={moving ? moving.kind : undefined}
            style={{ left, top, width: w, height: h }}
            tabIndex={0}
            aria-label={`Chart “${chart.title}”, of ${chart.source}. Arrow keys move it, Shift with the arrow keys resizes it, Delete removes it, Escape goes back to the cells.`}
            onKeyDown={event => keys(event, chart)}
          >
            <header
              className="ge-sheet-chart-head"
              onPointerDown={event => start(event, chart, 'move')}
              onPointerMove={move}
              onPointerUp={event => end(event, chart, box)}
              onPointerCancel={() => setDrag(null)}
            >
              <strong>{chart.title}</strong>
              <button type="button" className="ge-sheet-chart-remove" aria-label={`Remove the chart “${chart.title}”`} title="Remove chart"
                onPointerDown={event => event.stopPropagation()} onClick={() => remove(chart)}>
                <X size={13} strokeWidth={1.75} />
              </button>
            </header>
            {SHOWN_AS[chart.kind] && <p className="ge-sheet-chart-note">{SHOWN_AS[chart.kind]}</p>}
            {shown && shown.data.problems.length > 0 && <p className="ge-sheet-chart-note">{shown.data.problems[0]}</p>}
            {shown && !shown.data.problems.length && (shown.view.lines.some(line => line.points.length)
              // The shared chart styles (axis text, legend, values) live under .research-dataset.
              ? <div className="research-dataset ge-sheet-chart-body"><DatasetChart chart={shown.view} label={chart.title} height={plot} values={false} /></div>
              : <p className="ge-sheet-chart-note">The cells {chart.source} have no numbers to draw.</p>)}
            <span
              className="ge-sheet-chart-size"
              aria-hidden="true"
              onPointerDown={event => start(event, chart, 'size')}
              onPointerMove={move}
              onPointerUp={event => end(event, chart, box)}
              onPointerCancel={() => setDrag(null)}
            />
          </figure>
        );
      })}
    </div>
  );
}
