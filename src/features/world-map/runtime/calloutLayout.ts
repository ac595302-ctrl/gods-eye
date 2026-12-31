/** Where the full view's story cards go: beside their places, joined by a line, never over each other, the globe's
 * other cards, or the view's own panels (owner, 29 Nov 2026: cards clipped and misaligned). Its line does not run under a
 * panel either, so a place that a panel covers has no card. Pure and deterministic. A
 * card keeps its side while it still fits, so it does not jump as the globe settles; one that fits nowhere is left out
 * (its place keeps its point). */

export type Box = { left: number; top: number; right: number; bottom: number };
export type CalloutAnchor = { id: string; x: number; y: number };
export type CalloutPlacement = { id: string; left: number; top: number; side: number };
export type CalloutFrame = { width: number; height: number; card: { width: number; height: number }; centre: { x: number; y: number }; keepOut: readonly Box[] };

const SIDES = 16, REACH = [26, 54, 92], MARGIN = 14, GAP = 12;
const overlap = (a: Box, b: Box, gap = 0) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left) + gap) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) + gap);

export function cardBox(anchor: { x: number; y: number }, side: number, card: { width: number; height: number }): Box {
  const angle = (side % SIDES) / SIDES * Math.PI * 2, reach = REACH[Math.floor(side / SIDES)];
  const cx = anchor.x + Math.cos(angle) * (card.width / 2 + reach), cy = anchor.y + Math.sin(angle) * (card.height / 2 + reach);
  return { left: cx - card.width / 2, top: cy - card.height / 2, right: cx + card.width / 2, bottom: cy + card.height / 2 };
}

/** Whether the straight line between two points touches a box. */
export function lineTouches(from: { x: number; y: number }, to: { x: number; y: number }, box: Box) {
  let start = 0, end = 1;
  for (const [at, step, low, high] of [[from.x, to.x - from.x, box.left, box.right], [from.y, to.y - from.y, box.top, box.bottom]]) {
    if (!step) { if (at <= low || at >= high) return false; continue; }
    const a = (low - at) / step, b = (high - at) / step;
    start = Math.max(start, Math.min(a, b)); end = Math.min(end, Math.max(a, b));
  }
  return start < end;
}

export function layoutCallouts(anchors: readonly CalloutAnchor[], frame: CalloutFrame, previous: ReadonlyMap<string, number> = new Map()): CalloutPlacement[] {
  const placed: Array<CalloutPlacement & { box: Box }> = [];
  for (const anchor of anchors) {
    const outward = Math.atan2(anchor.y - frame.centre.y, anchor.x - frame.centre.x);
    let best: { side: number; box: Box; cost: number } | null = null;
    if (frame.keepOut.some(area => anchor.x > area.left && anchor.x < area.right && anchor.y > area.top && anchor.y < area.bottom)) continue;
    for (let side = 0; side < SIDES * REACH.length; side++) {
      const box = cardBox(anchor, side, frame.card);
      if (box.left < MARGIN || box.top < MARGIN || box.right > frame.width - MARGIN || box.bottom > frame.height - MARGIN) continue;
      if (frame.keepOut.some(area => overlap(box, area, GAP) > 0) || placed.some(other => overlap(box, other.box, GAP) > 0)) continue;
      const end = leaderEnd(anchor, box);
      if (frame.keepOut.some(area => lineTouches(anchor, end, area))) continue;
      const angle = (side % SIDES) / SIDES * Math.PI * 2, turn = Math.abs(Math.atan2(Math.sin(angle - outward), Math.cos(angle - outward)));
      // Other places under the card and cards under its line cost most, then reach, then turning away from the globe's rim.
      const covered = anchors.filter(other => other.id !== anchor.id && other.x > box.left - 8 && other.x < box.right + 8 && other.y > box.top - 8 && other.y < box.bottom + 8).length;
      const crossed = placed.filter(other => lineTouches(anchor, end, other.box)).length;
      const cost = (covered + crossed) * 60 + Math.floor(side / SIDES) * 16 + turn * 12 - (previous.get(anchor.id) === side ? 40 : 0);
      if (!best || cost < best.cost) best = { side, box, cost };
    }
    if (best) placed.push({ id: anchor.id, left: Math.round(best.box.left), top: Math.round(best.box.top), side: best.side, box: best.box });
  }
  return placed.map(({ box: _box, ...placement }) => placement);
}

/** Where a card's line meets its edge: the point of its border nearest its place (inside its rounded corners). */
export function leaderEnd(anchor: { x: number; y: number }, box: Box, radius = 12) {
  return { x: Math.max(box.left + radius, Math.min(box.right - radius, anchor.x)) === anchor.x ? anchor.x : anchor.x < box.left + radius ? box.left : box.right,
    y: Math.max(box.top + radius, Math.min(box.bottom - radius, anchor.y)) === anchor.y ? anchor.y : anchor.x >= box.left + radius && anchor.x <= box.right - radius ? (anchor.y < box.top ? box.top : box.bottom) : (box.top + box.bottom) / 2 };
}

/** Points along the great circle between two places, raised most at its middle, for a relation's line. */
export function arcPoints(from: { lat: number; lng: number }, to: { lat: number; lng: number }, steps = 36) {
  const rad = Math.PI / 180, vector = (p: { lat: number; lng: number }) => [Math.cos(p.lat * rad) * Math.cos(p.lng * rad), Math.cos(p.lat * rad) * Math.sin(p.lng * rad), Math.sin(p.lat * rad)];
  const a = vector(from), b = vector(to), angle = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
  if (angle < 1e-6) return [];
  const lift = Math.min(1_100_000, angle * 6_371_000 * .16);
  return Array.from({ length: steps + 1 }, (_, index) => {
    const t = index / steps, wa = Math.sin((1 - t) * angle) / Math.sin(angle), wb = Math.sin(t * angle) / Math.sin(angle), v = [a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb, a[2] * wa + b[2] * wb];
    return { lat: Math.atan2(v[2], Math.hypot(v[0], v[1])) / rad, lng: Math.atan2(v[1], v[0]) / rad, altitude: lift * Math.sin(Math.PI * t) };
  });
}

/** The part of a line to draw: its longest stretch over ground that faces the camera, and which of its ends go on behind
 * the globe (those ends fade; a raised line that is simply cut there hooks back over the globe's edge). */
export function arcStretch(faces: readonly boolean[]): { from: number; to: number; fadeFrom: boolean; fadeTo: boolean } | null {
  let best = { from: 0, to: -1 }, start = -1;
  for (let index = 0; index <= faces.length; index++) {
    if (faces[index]) { if (start < 0) start = index; continue; }
    if (start >= 0 && index - 1 - start > best.to - best.from) best = { from: start, to: index - 1 };
    start = -1;
  }
  return best.to > best.from ? { ...best, fadeFrom: best.from > 0, fadeTo: best.to < faces.length - 1 } : null;
}
