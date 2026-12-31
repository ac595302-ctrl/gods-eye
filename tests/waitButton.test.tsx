import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

// A press that takes a moment says so at the button itself; a quick one does not flicker (22 Dec 2026).
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
const React = (await import('react')).default, { act } = React, { createRoot } = await import('react-dom/client');
const { default: WaitButton } = await import('../src/shared/ui/WaitButton');
const host = dom.window.document.getElementById('root')!, root = createRoot(host), button = () => host.querySelector('button')!;
const wait = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
let presses = 0, finish: () => void = () => undefined, fail = false;
const work = () => { presses += 1; return new Promise<void>((resolve, reject) => { finish = () => fail ? reject(new Error('no')) : resolve(); }); };
await act(async () => root.render(React.createElement(WaitButton, { onPress: work, waiting: 'Opening…', icon: React.createElement('i') }, 'Save for later')));
await act(async () => { button().click(); });
assert.equal(button().textContent, 'Save for later', 'a quick answer does not flicker');
await wait(200);
assert.equal(button().textContent, 'Opening…'); assert.equal(button().getAttribute('aria-busy'), 'true'); assert.ok(button().querySelector('svg.animate-spin'));
await act(async () => { button().click(); });
assert.equal(presses, 1, 'a second press while it works does nothing');
await act(async () => finish()); await wait(5);
assert.equal(button().textContent, 'Save for later'); assert.equal(button().getAttribute('aria-busy'), null);
await act(async () => { button().click(); }); assert.equal(presses, 2, 'it can be pressed again after it is done');
await act(async () => finish()); await act(async () => root.unmount());
console.log('wait button: ok'); process.exit(0);
