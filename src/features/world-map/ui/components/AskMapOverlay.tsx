import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Newspaper } from 'lucide-react';
import { publisherIconUrl } from '../../../global-feed/runtime/sources-review/newsPublisher';
import { arcPoints, arcStretch, layoutCallouts, leaderEnd, type Box } from '../../runtime/calloutLayout';
import { screenPixelRatio } from '../mapPixelRatio';
import { mapProjector, type MapViewCamera } from '../../runtime/mapProjection';
import { useAskMapScene, type AskMapCallout } from '../askMapScene';
import type { NewsCardEntry } from './NewsCardLayer';
import { MAP_SYMBOL_ICONS } from './MapLayerGlyph';
import { lookColour } from '../../../../platform/theme/appLook';
// With the overlay itself: a narrow window shows it without the full view, and unstyled its canvas grew with every frame.
import '../askMapFullView.css';

/** Story cards, relation lines and country names over the globe in Ask Map's full view. HTML and SVG above the map, so no
 * look's filter dims them. A card stands beside its place with a thin line to it (calloutLayout keeps cards off each
 * other and off the view's panels). Positions follow the map's camera on the next frame after it changes, written
 * straight to the elements: no React render per frame. While the camera moves, cards keep their side; when it settles
 * they take the best free one. */
export type CountryLabel = { id: string; name: string; lat: number; lng: number; size: number };
type MapElement = HTMLElement & MapViewCamera;
type Placed = { left: number; top: number; side: number };
const CAMERA_EVENTS = ['gmp-centerchange', 'gmp-headingchange', 'gmp-tiltchange', 'gmp-rangechange', 'gmp-rollchange'];
const CARD = { width: 218, height: 64 };

export default function AskMapOverlay({ map, cards, labels }: { map: MapElement | null | undefined; cards: readonly NewsCardEntry[]; labels: readonly CountryLabel[] }) {
  const scene = useAskMapScene();
  const callouts = useMemo<readonly AskMapCallout[]>(() => scene.callouts ?? cards.map(card => ({ id: card.id, lat: card.lat, lng: card.lng, title: card.title, meta: card.meta, source: card.source, onSelect: card.onSelect })), [scene.callouts, cards]);
  const host = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), nodes = useRef(new Map<string, HTMLButtonElement>());
  const leaders = useRef(new Map<string, SVGPathElement>()), dots = useRef(new Map<string, SVGCircleElement>()), arcs = useRef(new Map<string, SVGPathElement>());
  const panels = useRef<Box[]>([]);
  const offsets = useRef(new Map<string, Placed>()), size = useRef({ width: 0, height: 0 }), frame = useRef(0), settle = useRef(0);
  // Each card's height, read when the cards are arranged: a read between two writes of a frame made the page lay out once per card.
  const heights = useRef(new Map<string, number>());
  const curves = useMemo(() => scene.lines.map(line => ({ key: line.key, points: arcPoints(line.from, line.to) })), [scene.lines]);
  const input = useRef({ callouts, labels, curves, keepOut: scene.keepOut }); input.current = { callouts, labels, curves, keepOut: scene.keepOut };

  const draw = useRef((_arrange: boolean) => {});
  draw.current = arrange => {
    frame.current = 0;
    const element = host.current, { width, height } = size.current;
    if (!element || !map || !width || !height) return;
    const project = mapProjector({ center: map.center, range: map.range, tilt: map.tilt, heading: map.heading, fov: map.fov, cameraPosition: map.cameraPosition }, width, height, 40);
    const anchors = input.current.callouts.flatMap(card => { const at = project?.(card.lat, card.lng, 30); return at && at.x > 0 && at.y > 0 && at.x < width && at.y < height ? [{ id: card.id, x: at.x, y: at.y }] : []; });
    let keepOutBoxes = panels.current;
    if (arrange) {
      // The view's panels and the overlay share one origin only when the map's frame is inset: keep-out boxes are in the
      // map host's pixels, so they are moved into this layer's.
      const origin = element.getBoundingClientRect(), parent = element.closest('.world-map-chrome, .world-globe-host')?.parentElement?.getBoundingClientRect() ?? origin;
      const dx = parent.left - origin.left, dy = parent.top - origin.top;
      const visible = { left: Math.max(0, parent.left - origin.left), top: Math.max(0, parent.top - origin.top), right: Math.min(width, parent.right - origin.left), bottom: Math.min(height, parent.bottom - origin.top) };
      const keepOut = keepOutBoxes = [...input.current.keepOut.map(box => ({ left: box.left + dx, top: box.top + dy, right: box.right + dx, bottom: box.bottom + dy })),
        { left: -1e4, top: -1e4, right: visible.left, bottom: 1e4 }, { left: visible.right, top: -1e4, right: 1e4, bottom: 1e4 }, { left: -1e4, top: -1e4, right: 1e4, bottom: visible.top }, { left: -1e4, top: visible.bottom, right: 1e4, bottom: 1e4 }];
      const centre = project?.(map.center?.lat ?? 0, map.center?.lng ?? 0) ?? { x: width / 2, y: height / 2 };
      const placed = layoutCallouts(anchors, { width, height, card: CARD, centre, keepOut }, new Map([...offsets.current].map(([id, value]) => [id, value.side])));
      const byId = new Map(anchors.map(anchor => [anchor.id, anchor]));
      offsets.current = new Map(placed.map(place => { const anchor = byId.get(place.id)!; return [place.id, { left: place.left - anchor.x, top: place.top - anchor.y, side: place.side }]; }));
    }
    const shown = new Map(anchors.map(anchor => [anchor.id, anchor]));
    if (arrange) {
      for (const [id, node] of nodes.current) node.hidden = !(shown.has(id) && offsets.current.has(id));
      for (const [id, node] of nodes.current) if (node.offsetHeight) heights.current.set(id, node.offsetHeight);
    }
    for (const card of input.current.callouts) {
      const node = nodes.current.get(card.id), leader = leaders.current.get(card.id), dot = dots.current.get(card.id), anchor = shown.get(card.id), offset = anchor && offsets.current.get(card.id);
      if (node) node.hidden = !offset;
      if (dot) { dot.style.display = anchor ? '' : 'none'; if (anchor) { dot.setAttribute('cx', anchor.x.toFixed(1)); dot.setAttribute('cy', anchor.y.toFixed(1)); } }
      if (leader) leader.style.display = offset ? '' : 'none';
      if (!node || !anchor || !offset) continue;
      const left = Math.round(anchor.x + offset.left), top = Math.round(anchor.y + offset.top);
      node.style.transform = `translate3d(${left}px, ${top}px, 0)`;
      const end = leaderEnd(anchor, { left, top, right: left + CARD.width, bottom: top + (heights.current.get(card.id) || CARD.height) });
      leader?.setAttribute('d', `M${anchor.x.toFixed(1)} ${anchor.y.toFixed(1)}L${end.x.toFixed(1)} ${end.y.toFixed(1)}`);
    }
    for (const curve of input.current.curves) {
      const path = arcs.current.get(curve.key);
      if (!path) continue;
      const drawn = curve.points.map(point => project?.(point.lat, point.lng, 30) ? project(point.lat, point.lng, point.altitude) : null), part = arcStretch(drawn.map(Boolean));
      if (!part) { path.setAttribute('d', ''); continue; }
      const ends = drawn.slice(part.from, part.to + 1) as Array<{ x: number; y: number }>;
      path.setAttribute('d', ends.map((at, index) => `${index ? 'L' : 'M'}${at.x.toFixed(1)} ${at.y.toFixed(1)}`).join(''));
      const fade = path.previousElementSibling as SVGLinearGradientElement | null, first = ends[0], last = ends.at(-1)!;
      if (fade && (part.fadeFrom || part.fadeTo)) {
        fade.setAttribute('x1', first.x.toFixed(1)); fade.setAttribute('y1', first.y.toFixed(1)); fade.setAttribute('x2', last.x.toFixed(1)); fade.setAttribute('y2', last.y.toFixed(1));
        fade.children[0].setAttribute('stop-opacity', part.fadeFrom ? '0' : '1'); fade.children[3].setAttribute('stop-opacity', part.fadeTo ? '0' : '1');
        path.style.stroke = `url(#${fade.id})`;
      } else path.style.stroke = '';
    }
    // Names keep clear of the story cards and the view's panels, so none is cut by an edge.
    if (arrange) panels.current = keepOutBoxes;
    const boxes = [...panels.current, ...input.current.callouts.flatMap(card => { const anchor = shown.get(card.id), offset = anchor && offsets.current.get(card.id); return anchor && offset ? [{ left: anchor.x + offset.left, top: anchor.y + offset.top, right: anchor.x + offset.left + CARD.width, bottom: anchor.y + offset.top + CARD.height + 8 }] : []; })];
    drawLabels(canvas.current, input.current.labels, project, width, height, [...shown.values()], boxes, map.range ?? 20_000_000);
  };
  const schedule = (arrange = false) => { if (!frame.current) frame.current = requestAnimationFrame(() => draw.current(arrange)); };
  const arrangeSoon = useRef(() => {});
  arrangeSoon.current = () => { window.clearTimeout(settle.current); settle.current = window.setTimeout(() => { host.current?.removeAttribute('data-moving'); cancelAnimationFrame(frame.current); frame.current = 0; draw.current(true); }, 140); };

  useLayoutEffect(() => { draw.current(true); }, [callouts, labels, curves, scene.keepOut, map]);
  useEffect(() => {
    const element = host.current;
    if (!map || !element) return;
    const move = () => { element.setAttribute('data-moving', ''); schedule(); arrangeSoon.current(); };
    const steady = () => arrangeSoon.current();
    for (const name of CAMERA_EVENTS) map.addEventListener(name, move);
    map.addEventListener('gmp-steadychange', steady);
    const observer = new ResizeObserver(entries => { const box = entries[0].contentRect; size.current = { width: Math.round(box.width), height: Math.round(box.height) }; schedule(true); });
    observer.observe(element);
    size.current = { width: element.clientWidth, height: element.clientHeight }; draw.current(true);
    return () => { for (const name of CAMERA_EVENTS) map.removeEventListener(name, move); map.removeEventListener('gmp-steadychange', steady); observer.disconnect(); window.clearTimeout(settle.current); cancelAnimationFrame(frame.current); frame.current = 0; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);

  const hold = <T,>(store: { current: Map<string, T> }, key: string) => (node: T | null) => { if (node) store.current.set(key, node); else store.current.delete(key); };
  return <div ref={host} className="askv-overlay">
    <canvas ref={canvas} className="askv-labels" aria-hidden="true"/>
    <svg aria-hidden="true">
      {curves.map((curve, index) => <g key={curve.key}>
        <linearGradient id={`askv-arc-fade-${index}`} gradientUnits="userSpaceOnUse">{[0, .35, .65, 1].map(offset => <stop key={offset} offset={offset}/>)}</linearGradient>
        <path ref={hold(arcs, curve.key)} className="askv-arc"/></g>)}
      {callouts.map(card => <path key={'l' + card.id} ref={hold(leaders, card.id)} className="askv-leader"/>)}
      {callouts.map(card => <circle key={'d' + card.id} ref={hold(dots, card.id)} className="askv-dot" r="3.5"/>)}
    </svg>
    {callouts.map(card => <button key={card.id} type="button" hidden className="askv-callout" ref={hold(nodes, card.id)} aria-label={`${card.title}. ${card.meta}`} title={card.title} onClick={card.onSelect}>
      <Mark source={card.source} symbol={card.symbol}/><small>{card.meta}</small><strong>{card.title}</strong>
    </button>)}
  </div>;
}

/** A report: its publisher's own registered icon, or a plain story mark. Any other record: its layer's symbol (a camera is
 * not a story, F-431). */
function Mark({ source, symbol }: { source?: string; symbol?: AskMapCallout['symbol'] }) {
  const report = !symbol || symbol === 'news', Icon = report ? Newspaper : MAP_SYMBOL_ICONS[symbol];
  const src = report && source ? publisherIconUrl({ source }) : undefined, [failed, setFailed] = useState(false);
  return <span className="askv-mark" aria-hidden="true">{src && !failed ? <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} onLoad={event => { if (event.currentTarget.naturalWidth < 8) setFailed(true); }}/> : <Icon size={11}/>}</span>;
}

/** Country names, largest first, only where they fit: never over each other or a story's place. */
function drawLabels(canvas: HTMLCanvasElement | null, labels: readonly CountryLabel[], project: ReturnType<typeof mapProjector>, width: number, height: number, places: ReadonlyArray<{ x: number; y: number }>, boxes: readonly Box[], range: number) {
  const context = canvas?.getContext('2d');
  if (!canvas || !context) return;
  const ratio = Math.min(2, screenPixelRatio());
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) { canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio); }
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  if (!project) return;
  context.textAlign = 'center'; context.textBaseline = 'middle'; context.font = '500 11.5px "SF Pro Text", -apple-system, system-ui, sans-serif';
  // A name shows when its country is big enough at this height to be worth it (largest outline, square degrees).
  const least = 8 * Math.min(1, range / 20_000_000) ** 2;
  const ink = lookColour('rgba(186, 222, 246, .86)');
  const taken: Box[] = [...boxes, ...places.map(place => ({ left: place.x - 12, top: place.y - 10, right: place.x + 12, bottom: place.y + 10 }))];
  for (const label of labels) {
    if (label.size < least) break;
    const at = project(label.lat, label.lng, 0);
    if (!at) continue;
    const half = context.measureText(label.name).width / 2 + 5, box = { left: at.x - half, top: at.y - 9, right: at.x + half, bottom: at.y + 9 };
    if (taken.some(other => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top)) continue;
    taken.push(box);
    context.fillStyle = 'rgba(2, 10, 20, .55)'; context.fillText(label.name, at.x, at.y + 1);
    context.fillStyle = ink; context.fillText(label.name, at.x, at.y);
  }
}
