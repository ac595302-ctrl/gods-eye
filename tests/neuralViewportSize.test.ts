import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { observeNeuralViewportSize } from '../src/features/neural-map/ui/neuralViewportSize';
const originals = { observer: globalThis.ResizeObserver, raf: globalThis.requestAnimationFrame, cancel: globalThis.cancelAnimationFrame };
let notify: ResizeObserverCallback = () => { };
let disconnected = 0, reads = 0;
let dimensions = { width: 1000, height: 600 };
const element = { getBoundingClientRect() { reads++; return dimensions; } } as HTMLElement;
globalThis.ResizeObserver = class {
    constructor(callback: ResizeObserverCallback) { notify = callback; }
    observe() { }
    unobserve() { }
    disconnect() { disconnected++; }
} as unknown as typeof ResizeObserver;
globalThis.requestAnimationFrame = callback => setTimeout(() => callback(0), 16) as unknown as number;
globalThis.cancelAnimationFrame = id => clearTimeout(id);
mock.timers.enable({ apis: ['setTimeout'] });
const fire = () => notify([{ target: element, contentRect: dimensions } as unknown as ResizeObserverEntry], {} as ResizeObserver);
try {
    const values: Array<{
        width: number;
        height: number;
    }> = [];
    const stop = observeNeuralViewportSize(element, value => values.push(value));
    mock.timers.tick(16);
    assert.deepEqual(values, [{ width: 1000, height: 600 }], 'first paint must not wait for a resize quiet period');
    for (let i = 0; i < 20; i++) {
        dimensions = { width: 1000 - i * 5, height: 600 };
        fire();
        mock.timers.tick(16);
    }
    mock.timers.tick(116);
    mock.timers.tick(16);
    assert.ok(values.length >= 2 && values.length <= 3, 'a 320ms sidebar transition needs only bounded/final publications, not 20 React/WebGL resizes');
    assert.deepEqual(values.at(-1), dimensions, 'final viewport geometry remains exact');
    assert.equal(reads, values.length, 'do not force a layout read on every intermediate observer notification');
    const beforeContinuous = values.length;
    for (let i = 0; i < 40; i++) {
        dimensions = { width: 800 + i, height: 600 };
        fire();
        mock.timers.tick(16);
    }
    assert.ok(values.length > beforeContinuous, 'a continuous held resize refreshes before it settles');
    dimensions = { width: 0, height: 0 };
    fire();
    mock.timers.tick(16);
    assert.deepEqual(values.at(-1), dimensions, 'hidden/zero-size host retires promptly');
    dimensions = { width: 900, height: 650 };
    fire();
    const beforeStop = values.length;
    stop();
    mock.timers.tick(1000);
    assert.equal(values.length, beforeStop, 'no publication after unmount');
    assert.equal(disconnected, 1);
    fire();
    mock.timers.tick(1000);
    assert.equal(values.length, beforeStop, 'late observer deliveries are inert');
}
finally {
    mock.timers.reset();
    globalThis.ResizeObserver = originals.observer;
    globalThis.requestAnimationFrame = originals.raf;
    globalThis.cancelAnimationFrame = originals.cancel;
}
console.log('Neural viewport first paint, coalescing, live resize, zero size and retirement passed.');
