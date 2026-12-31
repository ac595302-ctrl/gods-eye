import React, { useLayoutEffect, useRef, useState } from 'react';

export type Loop = { key: string; /** Rows of the drawing by their `data-place`. */ from: string; to: string; side: 'left' | 'right'; title: string; text?: string; /** Only when the person says so. */ dashed?: boolean; bright?: boolean; onPick?(): void };
type Line = { key: string; x: number; y: number; path: string; head: string };
const LABEL = 146, ROUND = 14;
/** The ways that lead back, beside the steps. They need room on both sides; without it the page says them in words under
 * the step where they start, and `onRoom` tells it so. */
export default function PlanLoops({ loops, room, onRoom, still }: { loops: Loop[]; room: boolean; onRoom(on: boolean): void; /** Changes when the drawing changes without a new size. */ still?: string }) {
  const own = useRef<HTMLDivElement>(null), [lines, setLines] = useState<Line[]>([]), key = loops.map(loop => Object.values(loop).filter(value => typeof value !== 'function').join()).join('|');
  useLayoutEffect(() => {
    const host = own.current?.parentElement; if (!host) return;
    const measure = () => {
      const frame = host.getBoundingClientRect(), scale = frame.width ? host.offsetWidth / frame.width : 1, wide = host.offsetWidth, middle = wide / 2;
      const places = new Map([...host.querySelectorAll<HTMLElement>('[data-place]')].map(node => { const box = node.getBoundingClientRect(); return [node.dataset.place!, { left: (box.left - frame.left) * scale, right: (box.right - frame.left) * scale, top: (box.top - frame.top) * scale, bottom: (box.bottom - frame.top) * scale }]; }));
      const lanes: { side: string; top: number; bottom: number; lane: number }[] = [], next: Line[] = []; let fits = true;
      for (const loop of loops) {
        const from = places.get(loop.from), to = places.get(loop.to); if (!from || !to) continue;
        const near = [...places.values()].filter(box => box.bottom > to.top && box.top < from.bottom), half = Math.max(...near.map(box => Math.max(middle - box.left, box.right - middle)));
        const lane = lanes.filter(other => other.side === loop.side && other.top < from.bottom && other.bottom > to.top).length; lanes.push({ side: loop.side, top: to.top, bottom: from.bottom, lane });
        const label = own.current?.querySelector<HTMLElement>(`[data-loop="${loop.key}"]`), wideLabel = (label?.offsetWidth || LABEL) / 2, least = half + wideLabel + 10 + lane * (LABEL + 6), most = middle - wideLabel; if (least > most) { fits = false; continue; }
        const away = Math.min(most, Math.max(least, 290 + lane * (LABEL + 6))), sign = loop.side === 'right' ? 1 : -1, x = middle + sign * away, start = (loop.side === 'right' ? from.right : from.left), end = (loop.side === 'right' ? to.right : to.left) + sign * 9;
        const low = (from.top + from.bottom) / 2 + lane * 9, high = (to.top + to.bottom) / 2 + lane * 9, y = (low + high) / 2, gap = (label?.offsetHeight || 40) / 2 + 5;
        const cut = low - high > gap * 2 + ROUND * 2;
        next.push({ key: loop.key, x, y, path: cut ? `M${start} ${low}H${x - sign * ROUND}Q${x} ${low} ${x} ${low - ROUND}V${y + gap}M${x} ${y - gap}V${high + ROUND}Q${x} ${high} ${x - sign * ROUND} ${high}H${end}` : `M${start} ${low}H${x - sign * ROUND}Q${x} ${low} ${x} ${low - ROUND}V${high + ROUND}Q${x} ${high} ${x - sign * ROUND} ${high}H${end}`, head: `M${end - sign * 9} ${high}l${sign * 10} -5.5v11z` });
      }
      onRoom(fits); setLines(old => JSON.stringify(old) === JSON.stringify(fits ? next : []) ? old : fits ? next : []);
    };
    measure(); const watch = new ResizeObserver(measure); watch.observe(host); for (const node of host.querySelectorAll('[data-place]')) watch.observe(node);
    return () => watch.disconnect();
  }, [key, still, room]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="plan-loops" ref={own} data-drawn={room && lines.length ? '' : undefined}>
    <svg aria-hidden="true">{lines.map(line => { const loop = loops.find(item => item.key === line.key); return loop && <g key={line.key} data-bright={loop.bright || undefined}><path d={line.path} strokeDasharray={loop.dashed ? '5 5' : undefined} /><path d={line.head} data-head="" /></g>; })}</svg>
    {loops.map(loop => { const line = lines.find(item => item.key === loop.key), inner = <><strong>{loop.title}</strong>{loop.text && <small>{loop.text}</small>}</>, props = { 'data-loop': loop.key, 'data-bright': loop.bright || undefined, style: line ? { left: line.x, top: line.y } : { visibility: 'hidden' as const } }; return loop.onPick ? <button key={loop.key} type="button" {...props} onClick={loop.onPick}>{inner}</button> : <p key={loop.key} {...props}>{inner}</p>; })}
  </div>;
}
