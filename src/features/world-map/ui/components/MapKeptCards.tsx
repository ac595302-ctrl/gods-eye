import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { GripHorizontal, Minus, Pin, X } from 'lucide-react';
import { cn } from '../../../../lib/utils';
import { useMapLane } from '../mapLane';
import { CARD_MARGIN, PINNED_CARD_MIN, clampCardFrame, frameBesidePanels, openCardFrame, type CardBounds, type CardFrame } from '../mapCardFrames';
import { UNPLACED, isCameraCard, mapCardLabel, mapCardTitle, type KeptCard } from '../keptCards';
import MapCardBody, { type MapCardTools } from './MapCardBody';
import { useCardMotion } from './cardMotion';
import './keptCards.css';

type CardActions = { onMove(id: string, frame: CardFrame): void; onRaise(id: string): void; onFold(id: string): void; onClose(id: string): void; onReplace(id: string, info: any): void };

function KeptCardWindow({ card, frame, order, bounds, tools, actions }: { card: KeptCard; frame: CardFrame; order: number; bounds: RefObject<CardBounds>; tools: MapCardTools; actions: CardActions }) {
  const node = useRef<HTMLDivElement | null>(null);
  const { startMove, startResize } = useCardMotion({ node, frame, bounds: () => bounds.current!, clamp: (next, box) => clampCardFrame(next, box, PINNED_CARD_MIN), onCommit: next => actions.onMove(card.id, next), resetKey: card.id });
  const label = mapCardLabel(card.info);
  return <div ref={node} role="dialog" aria-modal="false" aria-label={`Pinned: ${label}`} data-camera={isCameraCard(card)}
    onPointerDownCapture={() => actions.onRaise(card.id)} onFocusCapture={() => actions.onRaise(card.id)}
    style={{ left: 0, top: 0, width: frame.width, height: frame.height, zIndex: 61 + order, transform: `translate3d(${Math.round(frame.x)}px, ${Math.round(frame.y)}px, 0)`, contain: 'layout paint style' }}
    className={cn('world-map-detail-popup map-kept-card absolute flex min-h-0 flex-col overflow-hidden [background:var(--ge-inset)] border border-(--ge-hair) rounded-lg pointer-events-auto cursor-default', card.info?.newsGeoPoint && 'map-news-popup')}>
    <div onPointerDown={startMove} className="map-detail-drag-header relative z-20 flex shrink-0 items-center justify-between gap-3 cursor-grab active:cursor-grabbing border-b border-(--ge-hair) px-3 py-2 [background:var(--ge-inset)] select-none">
      <div className="flex min-w-0 items-center gap-2"><GripHorizontal className="w-4 h-4 shrink-0"/><Pin className="w-3.5 h-3.5 shrink-0"/>
        <h3 className="break-words text-xs font-semibold">{mapCardTitle(card.info)}</h3></div>
      <div className="flex shrink-0 items-center gap-1" onPointerDown={event => event.stopPropagation()}>
        <button type="button" aria-label={`Fold ${label}`} title="Fold into the strip under the search" onClick={() => actions.onFold(card.id)} className="p-1 rounded cursor-pointer"><Minus className="w-4 h-4"/></button>
        <button type="button" aria-label={`Unpin and close ${label}`} title="Unpin and close" onClick={() => actions.onClose(card.id)} className="p-1 rounded cursor-pointer"><X className="w-4 h-4"/></button>
      </div>
    </div>
    <MapCardBody info={card.info} tools={tools} pinned onPin={() => actions.onClose(card.id)} onSelect={info => actions.onReplace(card.id, info)}/>
    <div aria-hidden="true" onPointerDown={startResize} className="absolute bottom-1 right-1 z-30 h-5 w-5 cursor-se-resize rounded-br border-b border-r border-(--ge-ink-3) opacity-90 transition-opacity hover:opacity-100"/>
  </div>;
}

/** The pinned cards that are open. Panels have priority: while the layers panel, the Live Geo Feed or a newly opened card
 * takes a side, the pinned cards move into the free lane, and return to where they were put when it closes. */
export default function MapKeptCards({ cards, boundsNode, hidden, shown, tools, actions }: {
  cards: KeptCard[]; boundsNode: HTMLElement | null; hidden: boolean; shown: MutableRefObject<Map<string, CardFrame>>; tools: MapCardTools; actions: CardActions;
}) {
  const [area, setArea] = useState<CardBounds & { left: number } | null>(null), bounds = useRef<CardBounds>({ width: 1, height: 1 });
  useLayoutEffect(() => {
    if (!boundsNode) return;
    const read = () => setArea(current => {
      const next = { width: boundsNode.clientWidth, height: boundsNode.clientHeight, left: boundsNode.offsetLeft };
      bounds.current = next;
      return current && current.width === next.width && current.height === next.height && current.left === next.left ? current : next;
    });
    read();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    observer?.observe(boundsNode);
    return () => observer?.disconnect();
  }, [boundsNode]);
  const lane = useMapLane(), open = useMemo(() => cards.filter(card => card.open), [cards]);
  const frames = useMemo(() => {
    const placed = new Map<string, CardFrame>();
    if (!area) return placed;
    const free = { left: Math.max(CARD_MARGIN, lane.left - area.left), right: Math.min(area.width - CARD_MARGIN, (lane.width ? lane.right : area.width + area.left) - area.left) };
    for (const card of open) if (card.frame.x < UNPLACED) placed.set(card.id, frameBesidePanels(card.frame, area, free));
    for (const card of open) if (card.frame.x >= UNPLACED) placed.set(card.id, openCardFrame(card.frame, area, free, [...placed.values()]));
    return placed;
  }, [open, area, lane]);
  shown.current = frames;
  // A card that opened without a place keeps the one it was given.
  const { onMove } = actions;
  useEffect(() => { for (const card of open) { const frame = frames.get(card.id); if (card.frame.x >= UNPLACED && frame) onMove(card.id, frame); } }, [open, frames, onMove]);
  // Raising a card on pointer down must not move its button in the DOM before
  // pointer up. Only its z-index follows the stack. Keep focus and drags intact.
  const windows = useMemo(() => open.map((card, order) => ({card, order}))
    .sort((a, b) => a.card.id < b.card.id ? -1 : a.card.id > b.card.id ? 1 : 0), [open]);
  return <div className="map-kept-cards" data-hidden={hidden} inert={hidden}>
    {windows.map(({card, order}) => {
      const frame = frames.get(card.id);
      return frame && <KeptCardWindow key={card.id} card={card} frame={frame} order={order} bounds={bounds} tools={tools} actions={actions}/>;
    })}
  </div>;
}
