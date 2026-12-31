import { useMemo, useRef, useState, type KeyboardEvent, useLayoutEffect } from 'react';
import { dateTicks, roundTicks, thinned } from '../../shared/linePicture';
import '../deskLists.css';

export interface PictureMark { index: number; kind: 'buy' | 'sell'; text: string }
export const shortDay = (date: string, year = false) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });

/** One line over days, with an optional dashed line to compare it with, an axis at the right, and the trades on it. The
 * pointer, or the arrow keys, read the values of a day. `until` draws the picture only up to that day. */
export function LinePicture({ dates, values, against, format, label, name, againstName, height = 220, axis, baseline, marks = [], until, onPick }: {
  dates: string[]; values: number[]; against?: number[]; format(value: number): string; label: string; name?: string; againstName?: string; height?: number; axis?: boolean; baseline?: number; marks?: PictureMark[]; until?: number; onPick?(index: number): void;
}) {
  const box = useRef<HTMLDivElement>(null), [width, setWidth] = useState(0), [at, setAt] = useState<number | null>(null);
  useLayoutEffect(() => { const node = box.current; if (!node) return; const read = () => setWidth(node.clientWidth); read(); const watch = new ResizeObserver(read); watch.observe(node); return () => watch.disconnect(); }, []);
  const last = Math.min(until ?? values.length - 1, values.length - 1), bottom = height - 26, top = 12;
  const picture = useMemo(() => {
    if (!width || values.length < 2) return null;
    // A replay is scaled on the days that it has reached, so the frame never tells what comes next.
    const all = [...values.slice(0, last + 1), ...(against?.slice(0, last + 1) || []), ...(baseline === undefined ? [] : [baseline])].filter(Number.isFinite), low = Math.min(...all), high = Math.max(...all), span = high - low || Math.abs(high) || 1;
    const right = axis ? Math.max(40, ...roundTicks(low, high).map((tick) => format(tick).length * 7.4 + 14)) : 0, inner = width - right;
    const x = (index: number) => index / (values.length - 1) * inner, y = (value: number) => bottom - (value - low + span * 0.02) / (span * 1.05) * (bottom - top - 6);
    const path = (list: number[]) => { const shown = list.slice(0, last + 1); return thinned(shown, Math.max(200, Math.round(inner))).map((index, place) => `${place ? 'L' : 'M'}${x(index).toFixed(1)} ${y(shown[index]).toFixed(1)}`).join(''); };
    const main = path(values);
    return { inner, right, x, y, main, area: `${main}L${x(last).toFixed(1)} ${bottom}L0 ${bottom}Z`, against: against && against.length > 1 ? path(against) : '', ticks: axis ? roundTicks(low, high) : [], days: dateTicks(dates, x, 52) };
  }, [width, values, against, dates, axis, baseline, last, bottom, format]);
  const pick = (clientX: number) => { const node = box.current; if (!node || !picture) return; const rect = node.getBoundingClientRect(), inside = (clientX - rect.left) * (node.clientWidth / rect.width); setAt(Math.max(0, Math.min(last, Math.round(inside / picture.inner * (values.length - 1))))); };
  const keys = (event: KeyboardEvent) => { const move = { ArrowLeft: -1, ArrowRight: 1, PageUp: -21, PageDown: 21 }[event.key]; if (event.key === 'Escape') { setAt(null); return; } if (!move) return; event.preventDefault(); setAt((now) => Math.max(0, Math.min(last, (now ?? last) + move))); };
  const read = at === null ? null : Math.min(at, last), shownMarks = marks.filter((mark) => mark.index <= last);
  return <div ref={box} className="desk-line" style={{ height }} role="group" aria-label={label} tabIndex={0} onKeyDown={keys} onBlur={() => setAt(null)} onPointerMove={(event) => pick(event.clientX)} onPointerLeave={() => setAt(null)} onClick={() => { if (read !== null) onPick?.(read); }}>
    {picture && <svg width={width} height={height} aria-hidden="true">
      {picture.ticks.map((tick) => <g key={tick}><line className="desk-line-rule" x1={0} x2={picture.inner} y1={picture.y(tick)} y2={picture.y(tick)} /><text x={width - 2} y={picture.y(tick) + 4} textAnchor="end">{format(tick)}</text></g>)}
      {baseline !== undefined && <line className="desk-line-base" x1={0} x2={picture.inner} y1={picture.y(baseline)} y2={picture.y(baseline)} />}
      <path className="desk-line-area" d={picture.area} />
      {picture.against && <path className="desk-line-against" d={picture.against} />}
      <path className="desk-line-main" d={picture.main} />
      {picture.days.map((tick) => <text key={tick.index} x={picture.x(tick.index)} y={height - 7} textAnchor={picture.x(tick.index) > picture.inner - 20 ? 'end' : picture.x(tick.index) < 14 ? 'start' : 'middle'}>{tick.text}</text>)}
      {shownMarks.map((mark, index) => <circle key={index} className="desk-line-mark" data-kind={mark.kind} cx={picture.x(mark.index)} cy={picture.y(values[mark.index])} r={6} />)}
      {read !== null && <g className="desk-line-read"><line x1={picture.x(read)} x2={picture.x(read)} y1={top - 6} y2={bottom} /><circle cx={picture.x(read)} cy={picture.y(values[read])} r={4.5} /></g>}
    </svg>}
    {picture && read !== null && <div className="desk-tip desk-line-tip" role="status" style={picture.x(read) > picture.inner / 2 ? { right: width - picture.x(read) + 12 } : { left: picture.x(read) + 12 }}>
      <span>{shortDay(dates[read], true)}</span><dl><div><dt>{name || 'Value'}</dt><dd>{format(values[read])}</dd></div>{against && Number.isFinite(against[read]) && <div><dt>{againstName || 'Compared with'}</dt><dd>{format(against[read])}</dd></div>}</dl>
      {shownMarks.filter((mark) => mark.index === read).map((mark, index) => <em key={index}>{mark.text}</em>)}</div>}
  </div>;
}
