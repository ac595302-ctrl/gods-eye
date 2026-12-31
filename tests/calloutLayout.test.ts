import assert from 'node:assert/strict';
import { arcPoints, arcStretch, cardBox, layoutCallouts, leaderEnd, lineTouches } from '../src/features/world-map/runtime/calloutLayout';

/** The full view's story cards: never over each other or the view's panels, beside their place, steady while they fit. */
const card = { width: 218, height: 64 }, frame = { width: 1200, height: 800, card, centre: { x: 600, y: 340 }, keepOut: [{ left: 0, top: 0, right: 320, bottom: 800 }, { left: 180, top: 690, right: 1020, bottom: 800 }] };
const anchors = Array.from({ length: 12 }, (_, i) => ({ id: 'p' + i, x: 420 + (i % 4) * 130, y: 150 + Math.floor(i / 4) * 150 }));
const placed = layoutCallouts(anchors, frame), box = (p: { left: number; top: number }) => ({ left: p.left, top: p.top, right: p.left + card.width, bottom: p.top + card.height });
assert.ok(placed.length >= 8, `most cards find room (${placed.length} of 12)`);
for (const a of placed) {
  const A = box(a);
  assert.ok(A.left >= 14 && A.top >= 14 && A.right <= 1186 && A.bottom <= 786, 'inside the view');
  for (const area of frame.keepOut) assert.ok(A.right <= area.left || A.left >= area.right || A.bottom <= area.top || A.top >= area.bottom, 'clear of a panel');
  for (const b of placed) if (a !== b) { const B = box(b); assert.ok(A.right <= B.left || A.left >= B.right || A.bottom <= B.top || A.top >= B.bottom, `${a.id} clear of ${b.id}`); }
}
assert.deepEqual(layoutCallouts(anchors, frame), placed, 'the same view gives the same cards');
// A small camera move keeps each card on its side.
const moved = layoutCallouts(anchors.map(a => ({ ...a, x: a.x + 3, y: a.y + 2 })), frame, new Map(placed.map(p => [p.id, p.side])));
assert.ok(moved.filter(p => placed.find(q => q.id === p.id)?.side === p.side).length >= placed.length - 1, 'cards do not jump');
assert.deepEqual(layoutCallouts([{ id: 'x', x: 100, y: 100 }], { ...frame, keepOut: [{ left: 0, top: 0, right: 1200, bottom: 800 }] }), [], 'with no room there is no card');
// No line comes out from under a panel: a covered place has no card, and a place beside a panel has its card on the free side.
const panel = { left: 700, top: 0, right: 1200, bottom: 800 }, open = { ...frame, keepOut: [panel] };
assert.deepEqual(layoutCallouts([{ id: 'under', x: 760, y: 300 }], open), []);
const beside = layoutCallouts([{ id: 'beside', x: 690, y: 300 }], open)[0]; assert.ok(beside && beside.left + card.width < 700);
for (let x = 20; x < 700; x += 40) for (const place of layoutCallouts([{ id: 'one', x, y: 400 }], { ...open, keepOut: [panel, { left: 200, top: 300, right: 330, bottom: 380 }] })) assert.ok(!lineTouches({ x, y: 400 }, leaderEnd({ x, y: 400 }, box(place)), { left: 200, top: 300, right: 330, bottom: 380 }));
assert.ok(lineTouches({ x: 0, y: 0 }, { x: 10, y: 10 }, { left: 4, top: 4, right: 6, bottom: 6 })); assert.ok(!lineTouches({ x: 0, y: 0 }, { x: 3, y: 3 }, { left: 4, top: 4, right: 6, bottom: 6 })); assert.ok(!lineTouches({ x: 0, y: 7 }, { x: 10, y: 7 }, { left: 4, top: 4, right: 6, bottom: 6 }));
// The line ends on the card's border.
const b = cardBox({ x: 500, y: 300 }, 0, card), end = leaderEnd({ x: 500, y: 300 }, b);
assert.equal(end.x, b.left); assert.ok(end.y >= b.top && end.y <= b.bottom);
const above = { left: 400, top: 100, right: 618, bottom: 164 }; assert.deepEqual(leaderEnd({ x: 500, y: 300 }, above), { x: 500, y: 164 });
// A relation's line follows the great circle, starts and ends on its places and rises between them.
const arc = arcPoints({ lat: 0, lng: 0 }, { lat: 0, lng: 90 });
assert.ok(Math.abs(arc[0].lng) < 1e-9 && Math.abs(arc.at(-1)!.lng - 90) < 1e-9); assert.ok(Math.abs(arc[18].lng - 45) < 1e-6 && Math.abs(arc[18].lat) < 1e-6); assert.equal(Math.round(arc[0].altitude), 0); assert.ok(arc[18].altitude > 400_000);
assert.deepEqual(arcPoints({ lat: 5, lng: 5 }, { lat: 5, lng: 5 }), []);
// A line is drawn over the ground that faces the camera, and fades where it goes on behind the globe.
assert.deepEqual(arcStretch([true, true, true]), { from: 0, to: 2, fadeFrom: false, fadeTo: false });
assert.deepEqual(arcStretch([true, true, true, false, false]), { from: 0, to: 2, fadeFrom: false, fadeTo: true });
assert.deepEqual(arcStretch([true, false, true, true, true, false]), { from: 2, to: 4, fadeFrom: true, fadeTo: true }, 'the longest stretch');
assert.equal(arcStretch([false, true, false]), null); assert.equal(arcStretch([]), null);
console.log('calloutLayout: ok');
