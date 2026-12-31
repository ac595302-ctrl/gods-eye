import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MAP_HEIGHT, MAP_WIDTH, MOST_ZOOM, atPlace, storyVolume, insideWorld, mapLand, marksOf, namesOf, viewOf, zoomAt, type MapPoint, type MapView } from './newsMapView';
import type { StoryPlace } from './storyPlaces';

export interface MapLayerMark { id: string; name: string; lat: number; lng: number }
export interface MapFlight { to: MapView; at: number }
interface Props { places: StoryPlace[]; layers: MapLayerMark[]; selected: string | null; flight: MapFlight; live: React.MutableRefObject<MapView>; onSelect(key: string): void; onView(view: MapView): void }
const Land = React.memo(function Land() { return <path className="cw-map-land" d={mapLand()} fillRule="evenodd" vectorEffect="non-scaling-stroke" />; });
const words = (count: number) => `${count} ${count === 1 ? 'story' : 'stories'}`;

/** The drawing of the news map: it zooms (scroll, pinch, two presses, the buttons, + and −) and moves (drag, arrows).
 * Scrolling the page past it stays scrolling the page: only a scroll that begins with the pointer moved onto it zooms. */
export default function NewsMapPicture({ places, layers, selected, flight, live: now, onSelect, onView }: Props) {
  const frame = useRef<HTMLDivElement>(null), [width, setWidth] = useState(0), [view, setView] = useState<MapView>(flight.to);
  const moving = useRef(0), told = useRef(onView); told.current = onView;
  const put = useCallback((next: MapView) => { now.current = next; setView(next); }, [now]);
  const fly = useCallback((to: MapView, ms = 320) => {
    const win = frame.current?.ownerDocument.defaultView || window; win.cancelAnimationFrame(moving.current);
    const from = now.current, began = win.performance.now(), end = insideWorld(to);
    if (win.matchMedia('(prefers-reduced-motion: reduce)').matches) { put(end); told.current(end); return; }
    const step = (time: number) => {
      const part = Math.min(1, Math.max(0, (time - began) / ms)), ease = 1 - (1 - part) ** 3, k = from.k * (end.k / from.k) ** ease;
      // The middle moves with the size, so the way there is one straight look and not a swing.
      const along = end.k === from.k ? ease : (1 / from.k - 1 / k) / (1 / from.k - 1 / end.k);
      put(part === 1 ? end : insideWorld({ x: from.x + (end.x - from.x) * along, y: from.y + (end.y - from.y) * along, k }));
      if (part < 1) moving.current = win.requestAnimationFrame(step); else told.current(end);
    };
    moving.current = win.requestAnimationFrame(step);
  }, [now, put]);
  useLayoutEffect(() => {
    const node = frame.current; if (!node) return;
    const measure = () => setWidth(node.clientWidth); measure();
    const watch = new ResizeObserver(measure); watch.observe(node); return () => watch.disconnect();
  }, []);
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } fly(flight.to); }, [flight, fly]);
  useEffect(() => () => (frame.current?.ownerDocument.defaultView || window).cancelAnimationFrame(moving.current), []);

  const px = width / MAP_WIDTH, height = width * MAP_HEIGHT / MAP_WIDTH;
  const under = (clientX: number, clientY: number): MapPoint => { const box = frame.current!.getBoundingClientRect(), unit = box.width / MAP_WIDTH * now.current.k; return { x: now.current.x + (clientX - box.left - box.width / 2) / unit, y: now.current.y + (clientY - box.top - box.height / 2) / unit }; };

  // The wheel: a native listener, because the page must not scroll while the map zooms.
  useEffect(() => {
    const node = frame.current; if (!node) return;
    const win = node.ownerDocument.defaultView || window; let last = 0, mine = false, moved = false, settle = 0, seat = '';
    const move = (event: PointerEvent) => { const at = `${event.screenX}:${event.screenY}`; if (at !== seat) { seat = at; moved = true; } };
    const passing = (event: WheelEvent) => { if (!node.contains(event.target as Node)) { last = event.timeStamp; mine = false; moved = false; } };
    const wheel = (event: WheelEvent) => {
      if (event.timeStamp - last > 220) mine = moved || event.ctrlKey;
      last = event.timeStamp;
      const amount = (event.deltaMode === 1 ? 16 : 1) * event.deltaY, out = amount > 0 && now.current.k <= 1.001;
      if (!mine || (out && !event.ctrlKey)) { mine = false; return; }
      event.preventDefault(); win.cancelAnimationFrame(moving.current);
      put(zoomAt(now.current, under(event.clientX, event.clientY), Math.exp(-Math.max(-120, Math.min(120, amount)) * (event.ctrlKey ? 0.012 : 0.0042))));
      win.clearTimeout(settle); settle = win.setTimeout(() => told.current(now.current), 140);
    };
    node.addEventListener('pointermove', move); node.addEventListener('wheel', wheel, { passive: false }); win.addEventListener('wheel', passing, { passive: true, capture: true });
    return () => { node.removeEventListener('pointermove', move); node.removeEventListener('wheel', wheel); win.removeEventListener('wheel', passing, { capture: true }); win.clearTimeout(settle); };
  }, [now, put]);

  const drag = useRef<{ x: number; y: number; from: MapView; on: boolean } | null>(null), dragged = useRef(false);
  const down = (event: React.PointerEvent) => { if (event.button !== 0) return; dragged.current = false; if (now.current.k > 1.001) drag.current = { x: event.clientX, y: event.clientY, from: now.current, on: false }; };
  const move = (event: React.PointerEvent) => {
    const held = drag.current; if (!held) return;
    const dx = event.clientX - held.x, dy = event.clientY - held.y;
    if (!held.on) { if (Math.hypot(dx, dy) < 5) return; held.on = true; dragged.current = true; frame.current!.setPointerCapture(event.pointerId); frame.current!.dataset.held = ''; (frame.current?.ownerDocument.defaultView || window).cancelAnimationFrame(moving.current); }
    const unit = px * held.from.k; put(insideWorld({ ...held.from, x: held.from.x - dx / unit, y: held.from.y - dy / unit }));
  };
  const up = () => { if (drag.current?.on) { delete frame.current!.dataset.held; told.current(now.current); } drag.current = null; };
  const keys = (event: React.KeyboardEvent) => {
    const step = 60 / (px * now.current.k), go = (to: MapView) => { event.preventDefault(); fly(to, 180); };
    if (event.key === '+' || event.key === '=') go({ ...now.current, k: now.current.k * 1.8 });
    else if (event.key === '-') go({ ...now.current, k: now.current.k / 1.8 });
    else if (now.current.k > 1.001 && event.key.startsWith('Arrow')) go({ ...now.current, x: now.current.x + (event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0), y: now.current.y + (event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0) });
  };

  const marks = useMemo(() => px ? marksOf(places, view, px) : [], [places, view, px]);
  const seen = marks.filter(mark => Math.abs(mark.x) < width / 2 + mark.r && Math.abs(mark.y) < height / 2 + mark.r);
  const names = useMemo(() => namesOf(seen, width, height), [seen, width, height]);
  const at = (x: number, y: number): React.CSSProperties => ({ transform: `translate(${(width / 2 + x).toFixed(1)}px,${(height / 2 + y).toFixed(1)}px)` });
  const w = MAP_WIDTH / view.k, h = MAP_HEIGHT / view.k;
  return <div ref={frame} className="cw-map-frame" role="group" tabIndex={0} aria-label="Places that today's stories name. Scroll or press + and − to zoom, drag to move." data-zoomed={view.k > 1.001 || undefined}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={keys} onClickCapture={event => { if (dragged.current) { event.preventDefault(); event.stopPropagation(); dragged.current = false; } }}
    onDoubleClick={event => { if (!(event.target as Element).closest('button')) fly(zoomAt(now.current, under(event.clientX, event.clientY), 2.4), 240); }} style={{ aspectRatio: `${MAP_WIDTH} / ${MAP_HEIGHT.toFixed(1)}` }}>
    <svg className="cw-map-picture" viewBox={`${(view.x - w / 2).toFixed(3)} ${(view.y - h / 2).toFixed(3)} ${w.toFixed(3)} ${h.toFixed(3)}`} aria-hidden="true"><Land /></svg>
    {names.map(name => <span key={name.key} className="cw-map-label" data-end={name.end || undefined} data-on={name.key === selected || undefined} style={at(name.x, name.y)} aria-hidden="true"><i>{name.text}</i></span>)}
    {layers.map(layer => { const point = atPlace(layer), x = (point.x - view.x) * view.k * px, y = (point.y - view.y) * view.k * px;
      return px && Math.abs(x) < width / 2 && Math.abs(y) < height / 2 ? <button key={layer.id} type="button" className="cw-map-layer" style={at(x, y)} aria-pressed={selected === layer.id} aria-label={`Show the saved layer ${layer.name}`} title={layer.name} onClick={() => onSelect(layer.id)}><i /></button> : null; })}
    {[...seen].reverse().map(mark => { const one = mark.items.length === 1 ? mark.items[0] : null, on = mark.items.some(item => item.key === selected);
      const label = one ? `${one.label}: ${words(one.count)}` : `${mark.items.length} places close together: ${mark.items.map(item => item.label.split(',')[0]).join(', ')}. ${words(mark.count)}. Zoom in`;
      return <button key={mark.key} type="button" className="cw-map-place" data-count={mark.count > 1 || undefined} data-volume={storyVolume(mark.count)} data-group={!one || undefined} style={{ ...at(mark.x, mark.y), '--r': `${mark.r.toFixed(1)}px` } as React.CSSProperties} aria-pressed={on} aria-label={label} title={one ? label : mark.items.map(item => item.label.split(',')[0]).join(', ')}
        onClick={() => { if (one) onSelect(one.key); else { const to = viewOf(mark.items.map(atPlace), MOST_ZOOM); fly(to.k > now.current.k * 1.15 ? to : { ...to, k: now.current.k * 2.2 }); } }}><i>{mark.count > 1 ? mark.count : ''}</i></button>; })}
  </div>;
}
