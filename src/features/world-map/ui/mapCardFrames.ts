/** Where the World Map's cards sit (owner, 30 Nov 2026: keep a camera card open where it is, open several news cards, and
 * let the layers panel and the Live Geo Feed have priority). Pure geometry: no React, no DOM. */
export type CardFrame = { x: number; y: number; width: number; height: number };
export type CardBounds = { width: number; height: number };
/** The free part of the map between the visible panels. */
export type CardLane = { left: number; right: number };
export const CARD_MARGIN = 12, CARD_GAP = 12;
/** The map's own card keeps its size; a pinned card may be made smaller to sit beside others. */
export const CARD_MIN = { width: 320, height: 360 }, PINNED_CARD_MIN = { width: 260, height: 220 };
export function sameCardFrame(a: CardFrame, b: CardFrame) { return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height; }

export function clampCardFrame(frame: CardFrame, bounds: CardBounds, min = CARD_MIN): CardFrame {
  const maxWidth = Math.max(220, bounds.width - CARD_MARGIN * 2), maxHeight = Math.max(min === CARD_MIN ? 240 : 180, bounds.height - CARD_MARGIN * 2);
  const width = Math.min(Math.max(frame.width, Math.min(min.width, maxWidth)), maxWidth);
  const height = Math.min(Math.max(frame.height, Math.min(min.height, maxHeight)), maxHeight);
  return {
    x: Math.min(Math.max(frame.x, CARD_MARGIN), Math.max(CARD_MARGIN, bounds.width - width - CARD_MARGIN)),
    y: Math.min(Math.max(frame.y, CARD_MARGIN), Math.max(CARD_MARGIN, bounds.height - height - CARD_MARGIN)),
    width, height,
  };
}

/** The frame a pinned card shows at now: the one that was chosen, moved out from under a panel (and narrowed only when the
 * free lane is narrower than the card). When the panel closes the card returns, because the chosen frame is kept. A lane
 * too narrow for a card leaves it where it was chosen. */
export function frameBesidePanels(chosen: CardFrame, bounds: CardBounds, lane: CardLane): CardFrame {
  const frame = clampCardFrame(chosen, bounds, PINNED_CARD_MIN), room = lane.right - lane.left;
  if (room < 220) return frame;
  const width = Math.min(frame.width, room);
  return { ...frame, width, x: Math.min(Math.max(frame.x, lane.left), lane.right - width) };
}

/** News keeps the left briefing/layers and right feed clear. On very narrow
 * hosts, the selected story uses a bottom sheet, below the shortened rails. */
export function newsDetailFrame(bounds: CardBounds, leftRail: number, rightRail: number, nearby: number, stacked: boolean): CardFrame {
  const left = stacked ? CARD_MARGIN : leftRail + CARD_MARGIN;
  const right = bounds.width - (stacked ? 0 : rightRail) - CARD_MARGIN;
  const width = Math.min(nearby ? (nearby <= 3 ? 716 : 1080) : 374, Math.max(0, right - left));
  const availableHeight = Math.max(0, bounds.height - CARD_MARGIN - 64);
  const height = nearby ? Math.min(860, stacked ? bounds.height * .83 : availableHeight, availableHeight)
    : Math.min(550, stacked ? bounds.height * .57 : availableHeight);
  return { x: right - width, y: stacked ? Math.max(CARD_MARGIN, bounds.height - CARD_MARGIN - 56 - height) : CARD_MARGIN, width, height };
}

export const framesCross = (a: CardFrame, b: CardFrame) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
/** A place for one more card: the rightmost free place in the lane, else a step down and left of the last card. */
export function openCardFrame(size: { width: number; height: number }, bounds: CardBounds, lane: CardLane, taken: readonly CardFrame[], top = CARD_MARGIN): CardFrame {
  const width = Math.min(size.width, Math.max(PINNED_CARD_MIN.width, lane.right - lane.left)), height = Math.min(size.height, Math.max(PINNED_CARD_MIN.height, bounds.height - top - CARD_MARGIN));
  const xs = [lane.right - width, ...taken.flatMap(card => [card.x - CARD_GAP - width, card.x + card.width + CARD_GAP]), lane.left].filter(x => x >= lane.left - .5 && x + width <= lane.right + .5).sort((a, b) => b - a);
  const ys = [top, ...taken.map(card => card.y + card.height + CARD_GAP)].filter(y => y + height <= bounds.height - CARD_MARGIN + .5).sort((a, b) => a - b);
  for (const x of xs) for (const y of ys) { const place = { x, y, width, height }; if (!taken.some(card => framesCross(place, card))) return place; }
  const step = (taken.length % 6) * 28;
  return clampCardFrame({ x: Math.max(lane.left, lane.right - width - step), y: top + step, width, height }, bounds, PINNED_CARD_MIN);
}
