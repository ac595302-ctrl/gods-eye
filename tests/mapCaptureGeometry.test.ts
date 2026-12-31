import assert from 'node:assert/strict';
import {
  adjustMapSelection, captureRect, containsCaptureRect, initialMapSelection, reflowMapSelection, snapRect,
  type MapFrameSelection,
} from '../src/features/world-map/ui/mapCaptureGeometry';

const bounds = { width: 1000, height: 800 };
const original = initialMapSelection(bounds, 'selection');
assert.deepEqual(original.rect, { left: 120, top: 96, width: 760, height: 608 });

// Move freely, stop at the viewport's edge and keep the selected size.
assert.deepEqual(adjustMapSelection(original, 'selection', 'move', 45, -20).rect,
  { left: 165, top: 76, width: 760, height: 608 });
assert.deepEqual(adjustMapSelection(original, 'selection', 'move', 900, 900).rect,
  { left: 240, top: 192, width: 760, height: 608 });
assert.deepEqual(adjustMapSelection(original, 'selection', 'move', -900, -900).rect,
  { left: 0, top: 0, width: 760, height: 608 });

// A free resize anchors the opposite corner, cannot invert and preserves
// enough space for the map provider when the current viewport can fit it.
assert.deepEqual(adjustMapSelection(original, 'selection', 'nw', 100, 50).rect,
  { left: 220, top: 146, width: 660, height: 558 });
assert.deepEqual(adjustMapSelection(original, 'selection', 'nw', 2000, 2000).rect,
  { left: 620, top: 504, width: 260, height: 200 });
assert.deepEqual(adjustMapSelection(original, 'selection', 'se', 500, 500).rect,
  { left: 120, top: 96, width: 880, height: 704 });

// Resizing a preset retains its fixed aspect and the appropriate anchor.
const landscape = initialMapSelection({ width: 960, height: 720 }, '16:9');
assert.deepEqual(landscape.rect, { left: 0, top: 90, width: 960, height: 540 });
const shrunk = adjustMapSelection(landscape, '16:9', 'e', -160, 0);
assert.deepEqual(shrunk.rect, { left: 0, top: 135, width: 800, height: 450 });
const moved = adjustMapSelection(shrunk, '16:9', 'move', 50, -100);
assert.deepEqual(moved.rect, { left: 50, top: 35, width: 800, height: 450 });
const corner = adjustMapSelection(moved, '16:9', 'ne', -80, 45);
assert.deepEqual(corner.rect, { left: 50, top: 80, width: 720, height: 405 });

const whole = initialMapSelection(bounds, 'map');
assert.deepEqual(adjustMapSelection(whole, 'map', 'nw', 120, 120), whole);
assert.deepEqual(reflowMapSelection(whole, { width: 530, height: 400 }, 'map').rect,
  { left: 0, top: 0, width: 530, height: 400 });

// Host resizes map-space selections, including changed aspect ratios.
assert.deepEqual(reflowMapSelection(original, { width: 500, height: 400 }, 'selection').rect,
  { left: 60, top: 48, width: 380, height: 304 });
const narrow = reflowMapSelection(moved, { width: 480, height: 720 }, '16:9');
assert.equal(narrow.rect.width / narrow.rect.height, 16 / 9);
assert.equal(narrow.rect.width, 400);
assert.equal(narrow.rect.height, 225);
assert.ok(containsCaptureRect({ left: 0, top: 0, ...narrow.bounds }, narrow.rect));

// The capture uses the exact offset within the page and rejects stale or
// impossible regions before the native bridge is reached.
const onPage = { left: 113.25, top: 48.5, ...bounds };
assert.deepEqual(captureRect(onPage, 'selection', original),
  { left: 233.25, top: 144.5, width: 760, height: 608 });
assert.throws(() => captureRect({ ...onPage, width: 997 }, 'selection', original), /changed size/);
const outside: MapFrameSelection = { bounds, rect: { left: -1, top: 0, width: 500, height: 300 } };
assert.throws(() => captureRect(onPage, 'selection', outside), /outside the map/);
assert.ok(containsCaptureRect(onPage, snapRect(onPage, '9:16')));
console.log('map picture selection: movement, resize, presets, host reflow and exact page-space frame pass');
