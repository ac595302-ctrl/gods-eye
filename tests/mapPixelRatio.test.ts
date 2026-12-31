import assert from 'node:assert/strict';
/** The map renderer is told a lower display density; everything else, and the page after the map, keep the real one. */
let real = 2; (globalThis as any).window = {}; Object.defineProperty((globalThis as any).window, 'devicePixelRatio', { configurable: true, enumerable: true, get: () => real });
const { limitMapPixelRatio, screenPixelRatio, MAP_PIXEL_RATIO_LIMIT } = await import('../src/features/world-map/ui/mapPixelRatio');
const win = (globalThis as any).window;
assert.equal(limitMapPixelRatio(MAP_PIXEL_RATIO_LIMIT), true); assert.equal(win.devicePixelRatio, MAP_PIXEL_RATIO_LIMIT); assert.equal(screenPixelRatio(), 2);
real = 1; assert.equal(win.devicePixelRatio, 1, 'a plain display is never told more than it has'); real = 2;
assert.equal(limitMapPixelRatio(MAP_PIXEL_RATIO_LIMIT), false, 'nothing to do twice'); assert.equal(limitMapPixelRatio(null), true); assert.equal(win.devicePixelRatio, 2, 'restored');
console.log('mapPixelRatio: ok');
