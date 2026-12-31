import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, useLayoutEffect } from 'react';
import type { DatasetViewAnswer } from '../../../../platform/datasets/shared/datasetView';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import { contentWidth } from '../../../../platform/windows/useBoxWidth';

/**
 * The chart of a live dataset block (F-407 A4): a line or bar chart drawn from the points the server computed. One y axis,
 * 2 px lines, markers only when the points are few, a legend from two series and labels at the line ends up to four.
 * Colours follow the series in a fixed order (never its rank after a filter changes). Hover, or the arrow keys, show the
 * values at one x; "Show values" lists every plotted value as a table.
 */
type Chart = NonNullable<DatasetViewAnswer['chart']>;
export const SERIES_COLOURS = ['#5cc8e8', '#e8a65c', '#a596f2', '#6fd39b', '#ec8aa6', '#cfd47c'] as const;
const HEIGHT = 240;
const NUMBER = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const COMPACT = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });

function niceTicks(min: number, max: number, count = 4): number[] {
  if (min === max) { const pad = Math.abs(min) * 0.1 || 1; min -= pad; max += pad; }
  const raw = (max - min) / count, power = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(factor => factor * power).find(value => value >= raw) ?? raw;
  const ticks: number[] = [];
  for (let value = Math.floor(min / step) * step; value <= max + step * 1e-9; value += step) ticks.push(Number(value.toPrecision(12)));
  if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}
const timeOf = (value: string | number) => typeof value === 'number' ? value : Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + 'T00:00:00Z' : value);
function xLabel(value: string | number, kind: Chart['xKind'], spanDays: number): string {
  if (kind === 'number') return NUMBER.format(Number(value));
  if (kind !== 'time') return String(value);
  const at = timeOf(value);
  if (!Number.isFinite(at)) return String(value);
  const date = new Date(at), dateOnly = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  return spanDays < 2 && !dateOnly ? date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(spanDays > 300 ? { year: 'numeric' } : {}), ...(dateOnly ? { timeZone: 'UTC' } : {}) });
}

/** `height` sets the plot's height (a Sheet chart fills its frame); `values: false` drops Show values where the values are
 * already beside the chart, as in a Sheet's cells. */
export default function DatasetChart({ chart, label, height = HEIGHT, values = true }: { chart: Chart; label: string; height?: number; values?: boolean }) {
  const ownerWindow = useOwnerWindow();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  useLayoutEffect(() => {
    const node = box.current, Observer = (ownerWindow as Window & typeof globalThis).ResizeObserver;
    if (!node || typeof Observer === 'undefined') return;
    const read = (now: number) => { if (now > 0) setWidth(Math.max(280, Math.round(now))); };
    read(contentWidth(node));
    const observer = new Observer(entries => read(entries[0].contentRect.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, [ownerWindow]);

  const unit = chart.y.unit && !chart.y.name.includes(`(${chart.y.unit})`) ? chart.y.unit : '';
  const model = useMemo(() => {
    const xs = [...new Set(chart.lines.flatMap(line => line.points.map(point => String(point.x))))];
    const raw = new Map(chart.lines.flatMap(line => line.points.map(point => [String(point.x), point.x] as const)));
    if (chart.kind === 'line' && chart.xKind === 'time') xs.sort((a, b) => timeOf(raw.get(a)!) - timeOf(raw.get(b)!));
    if (chart.kind === 'line' && chart.xKind === 'number') xs.sort((a, b) => Number(a) - Number(b));
    const values = chart.lines.flatMap(line => line.points.map(point => point.y));
    const ticks = niceTicks(Math.min(0, ...values), Math.max(0, ...values));
    const times = chart.xKind === 'time' ? xs.map(x => timeOf(raw.get(x)!)).filter(Number.isFinite) : [];
    const spanDays = times.length ? (Math.max(...times) - Math.min(...times)) / 86_400_000 : 0;
    const at = new Map(chart.lines.map(line => [line.name, new Map(line.points.map(point => [String(point.x), point]))]));
    return { xs, raw, ticks, spanDays, at };
  }, [chart]);

  const direct = chart.kind === 'line' && chart.lines.length > 1 && chart.lines.length <= 4;
  const tickText = (value: number) => Math.abs(value) >= 10_000 ? COMPACT.format(value) : NUMBER.format(value);
  const left = Math.min(72, 14 + Math.max(...model.ticks.map(tick => tickText(tick).length)) * 6.6), right = direct ? 112 : 16, top = 12, bottom = 30;
  const plotWidth = Math.max(40, width - left - right), plotHeight = height - top - bottom;
  const yMin = model.ticks[0], yMax = model.ticks[model.ticks.length - 1];
  const yOf = (value: number) => top + plotHeight - (value - yMin) / (yMax - yMin || 1) * plotHeight;
  const continuous = chart.kind === 'line' && chart.xKind !== 'category';
  const xValue = (key: string) => chart.xKind === 'time' ? timeOf(model.raw.get(key)!) : Number(model.raw.get(key));
  const xMin = continuous ? Math.min(...model.xs.map(xValue)) : 0, xMax = continuous ? Math.max(...model.xs.map(xValue)) : 0;
  const band = plotWidth / Math.max(1, model.xs.length);
  const xOf = (key: string, index: number) => continuous ? left + (xMax === xMin ? plotWidth / 2 : (xValue(key) - xMin) / (xMax - xMin) * plotWidth) : left + band * index + band / 2;
  const positions = model.xs.map((key, index) => xOf(key, index));
  const labelEvery = Math.max(1, Math.ceil(model.xs.length / Math.max(2, Math.floor(plotWidth / 86))));
  const markers = chart.kind === 'line' && Math.max(...chart.lines.map(line => line.points.length)) <= 40;

  const nearest = (clientX: number) => {
    const rect = box.current?.querySelector('svg')?.getBoundingClientRect();
    if (!rect || !positions.length) return null;
    const x = (clientX - rect.left) * (width / rect.width);
    let best = 0;
    positions.forEach((position, index) => { if (Math.abs(position - x) < Math.abs(positions[best] - x)) best = index; });
    return best;
  };
  const move = (event: PointerEvent<SVGRectElement>) => setHover(nearest(event.clientX));
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Escape') return;
    event.preventDefault();
    if (event.key === 'Escape') { setHover(null); return; }
    setHover(current => current === null ? (event.key === 'ArrowLeft' ? model.xs.length - 1 : 0) : Math.max(0, Math.min(model.xs.length - 1, current + (event.key === 'ArrowLeft' ? -1 : 1))));
  };

  // End labels: at each line's last point, nudged apart so two close lines do not overlap.
  const ends = direct ? chart.lines.map((line, index) => { const last = line.points[line.points.length - 1]; return { name: line.name, index, y: last ? yOf(last.y) : top }; }).sort((a, b) => a.y - b.y) : [];
  for (let index = 1; index < ends.length; index++) if (ends[index].y - ends[index - 1].y < 15) ends[index].y = ends[index - 1].y + 15;

  const hoverKey = hover === null ? null : model.xs[hover];
  const tipLeft = hover === null ? 0 : Math.min(Math.max(positions[hover] + 12, 8), width - 200);
  const groupWidth = band * 0.72, barGap = 2, barWidth = Math.max(2, (groupWidth - barGap * (chart.lines.length - 1)) / Math.max(1, chart.lines.length));
  const zero = yOf(Math.max(yMin, Math.min(0, yMax)));
  const barPath = (x: number, y0: number, y1: number, w: number) => {
    const up = y1 < y0, height = Math.abs(y0 - y1), radius = Math.min(4, w / 2, height);
    if (height < 0.5) return '';
    return up ? `M${x},${y0}V${y1 + radius}Q${x},${y1} ${x + radius},${y1}H${x + w - radius}Q${x + w},${y1} ${x + w},${y1 + radius}V${y0}Z`
      : `M${x},${y0}V${y1 - radius}Q${x},${y1} ${x + radius},${y1}H${x + w - radius}Q${x + w},${y1} ${x + w},${y1 - radius}V${y0}Z`;
  };

  return <div className="research-dataset-chart">
    {chart.lines.length > 1 && <ul className="research-dataset-legend" aria-label="Series">{chart.lines.map((line, index) => <li key={line.name}><span style={{ background: SERIES_COLOURS[index] }} aria-hidden="true" />{line.name}</li>)}</ul>}
    <div ref={box} className="research-dataset-plot" tabIndex={0} role="group" aria-label={`${label}. Use the arrow keys to read the values.`} onKeyDown={keys} onBlur={() => setHover(null)}>
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} aria-hidden="true">
        {model.ticks.map(tick => <g key={tick}>
          <line x1={left} x2={left + plotWidth} y1={yOf(tick)} y2={yOf(tick)} className={tick === 0 ? 'is-zero' : undefined} />
          <text x={left - 8} y={yOf(tick) + 4} textAnchor="end">{tickText(tick)}</text>
        </g>)}
        {model.xs.map((key, index) => index % labelEvery === 0 && <text key={key} x={positions[index]} y={height - 10} textAnchor="middle">{xLabel(model.raw.get(key)!, chart.xKind, model.spanDays)}</text>)}
        {chart.kind === 'line' && hoverKey !== null && <line className="research-dataset-crosshair" x1={positions[hover!]} x2={positions[hover!]} y1={top} y2={top + plotHeight} />}
        {chart.kind === 'bar' && chart.lines.map((line, lineIndex) => model.xs.map((key, index) => {
          const point = model.at.get(line.name)?.get(key);
          if (!point) return null;
          const x = left + band * index + (band - groupWidth) / 2 + lineIndex * (barWidth + barGap);
          return <path key={line.name + key} d={barPath(x, zero, yOf(point.y), barWidth)} fill={SERIES_COLOURS[lineIndex]} opacity={hover === null || hover === index ? 1 : 0.45} />;
        }))}
        {chart.kind === 'line' && chart.lines.map((line, lineIndex) => {
          const points = model.xs.map((key, index) => ({ point: model.at.get(line.name)?.get(key), x: positions[index] })).filter(entry => entry.point);
          return <g key={line.name}>
            <path d={points.map((entry, index) => `${index ? 'L' : 'M'}${entry.x},${yOf(entry.point!.y)}`).join('')} fill="none" stroke={SERIES_COLOURS[lineIndex]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {(markers || points.length === 1) && points.map(entry => <circle key={entry.x} cx={entry.x} cy={yOf(entry.point!.y)} r={4} fill={SERIES_COLOURS[lineIndex]} className="research-dataset-marker" />)}
            {hoverKey !== null && model.at.get(line.name)?.get(hoverKey) && <circle cx={positions[hover!]} cy={yOf(model.at.get(line.name)!.get(hoverKey)!.y)} r={5} fill={SERIES_COLOURS[lineIndex]} className="research-dataset-marker" />}
          </g>;
        })}
        {ends.map(end => <g key={end.name}>
          <line x1={left + plotWidth + 8} x2={left + plotWidth + 18} y1={end.y} y2={end.y} stroke={SERIES_COLOURS[end.index]} strokeWidth={2} />
          <text className="research-dataset-end" x={left + plotWidth + 22} y={end.y + 4}>{end.name}</text>
        </g>)}
        <rect x={left} y={top} width={plotWidth} height={plotHeight} fill="transparent" onPointerMove={move} onPointerLeave={() => setHover(null)} />
      </svg>
      {hoverKey !== null && <div className="research-dataset-tip" style={{ left: tipLeft }} role="status">
        <strong>{xLabel(model.raw.get(hoverKey)!, chart.xKind, model.spanDays)}</strong>
        {chart.lines.map((line, index) => { const point = model.at.get(line.name)?.get(hoverKey); return point ? <span key={line.name}><i style={{ background: SERIES_COLOURS[index] }} aria-hidden="true" />{chart.lines.length > 1 ? `${line.name}: ` : ''}{NUMBER.format(point.y)}{unit ? ` ${unit}` : ''}</span> : null; })}
      </div>}
    </div>
    {values && <button type="button" className="research-dataset-toggle" aria-expanded={table} onClick={() => setTable(value => !value)}>{table ? 'Hide values' : 'Show values'}</button>}
    {values && table && <div className="research-dataset-table-scroll"><table>
      <caption className="research-dataset-hidden">{label}</caption>
      <thead><tr><th scope="col">{chart.x.name}</th>{chart.lines.map(line => <th scope="col" key={line.name} className="is-number">{chart.lines.length > 1 ? line.name : chart.y.name}{unit && chart.lines.length > 1 ? ` (${unit})` : ''}</th>)}</tr></thead>
      <tbody>{model.xs.map(key => <tr key={key}><th scope="row">{xLabel(model.raw.get(key)!, chart.xKind, model.spanDays)}</th>{chart.lines.map(line => { const point = model.at.get(line.name)?.get(key); return <td key={line.name} className="is-number">{point ? NUMBER.format(point.y) : ''}</td>; })}</tr>)}</tbody>
    </table></div>}
  </div>;
}
