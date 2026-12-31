import assert from 'node:assert/strict';
import { neuralRenderWidth } from '../src/features/neural-map/ui/neuralRenderWidth';

for (const initial of [320, 700, 1200, 1440, 2000]) {
  for (const direction of [-1, 1]) {
    let capacity = neuralRenderWidth(initial);
    const original = capacity;
    // The actual app sidebar moves between 76 and 224 CSS pixels.
    for (let cycle = 0; cycle < 6; cycle++) {
      for (let frame = 0; frame <= 30; frame++) {
        const width = initial + direction * 148 * frame / 30;
        capacity = neuralRenderWidth(width, capacity);
        assert.equal(capacity, original, 'sidebar motion must not reallocate the drawing buffer');
        assert.ok(capacity >= width, 'the visible viewport stays covered');
        assert.ok(capacity - width <= 384, 'overscan stays bounded');
      }
      capacity = neuralRenderWidth(initial, capacity);
    }
  }
}
let capacity = neuralRenderWidth(2000);
capacity = neuralRenderWidth(480, capacity);
assert.ok(capacity >= 480 && capacity <= 800, 'a real large shrink releases unused capacity');
capacity = neuralRenderWidth(2800, capacity);
assert.ok(capacity >= 2800 && capacity <= 3120, 'a real expansion acquires sufficient bounded capacity');
console.log('Neural canvas sidebar reuse, coverage and resize bounds passed.');
