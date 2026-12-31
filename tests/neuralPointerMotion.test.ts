import assert from 'node:assert/strict';
import {NEURAL_QUIET_MS,neuralPointerDown,neuralPointerMotion,neuralPointerMove,neuralPointerMoving,neuralPointerQuiet,neuralPointerRested,neuralPointerUp} from '../src/features/neural-map/ui/neuralPointerMotion';

// Owner, 11 Dec 2026: a node that slides under the pointer while the camera moves is not chosen or previewed.

// A still press and release is a click: the map is not moving.
{
  const motion = neuralPointerMotion();
  neuralPointerDown(motion, 100, 100);
  assert.equal(neuralPointerMove(motion, 102, 101, 10), false, 'a small wobble is not a drag');
  assert.equal(neuralPointerMoving(motion, 10), false);
  neuralPointerUp(motion, 20);
  assert.equal(neuralPointerMoving(motion, 21), false, 'a click leaves no quiet time');
}

// A drag moves the camera; for a short time after it, hovers and clicks are ignored.
{
  const motion = neuralPointerMotion();
  neuralPointerDown(motion, 100, 100);
  assert.equal(neuralPointerMove(motion, 120, 100, 50), true, 'moving beyond the threshold starts a drag');
  assert.equal(neuralPointerMove(motion, 160, 100, 60), false, 'a drag starts once');
  assert.equal(neuralPointerMoving(motion, 70), true, 'while dragging');
  neuralPointerUp(motion, 500);
  assert.equal(neuralPointerMoving(motion, 500 + NEURAL_QUIET_MS - 1), true, 'the glide after the release');
  assert.equal(neuralPointerMoving(motion, 500 + NEURAL_QUIET_MS + 1), false, 'then the map listens again');
}

// A wheel turn zooms: hovers and clicks wait for the zoom to settle.
{
  const motion = neuralPointerMotion();
  neuralPointerQuiet(motion, 1000);
  assert.equal(neuralPointerMoving(motion, 1200), true);
  assert.equal(neuralPointerMoving(motion, 1000 + NEURAL_QUIET_MS + 1), false);
}

// Moves without a press never count as a drag.
{
  const motion = neuralPointerMotion();
  assert.equal(neuralPointerMove(motion, 500, 500, 0), false);
  assert.equal(neuralPointerMoving(motion, 0), false);
}

// The preview opens only for a pointer that rests on the node it met.
assert.equal(neuralPointerRested({clientX: 10, clientY: 10}, {clientX: 20, clientY: 15}), true);
assert.equal(neuralPointerRested({clientX: 10, clientY: 10}, {clientX: 60, clientY: 10}), false);
assert.equal(neuralPointerRested(null, {clientX: 60, clientY: 10}), true);

console.log('neural pointer motion: clicks, drags, glides and wheel turns are told apart');
