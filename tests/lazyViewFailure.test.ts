import assert from 'node:assert/strict';
import { Component, createElement as h, Suspense, type ReactNode } from 'react';
import { JSDOM } from 'jsdom';

/** A part that cannot load reaches the nearest error page after one read, also where its placeholder shows at once
 * (`placeholderAfterMs` 0). There React asked for it again without end: a full core, and no error page (22 Dec 2026). */
const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://example.test/' });
for (const key of ['window', 'document', 'Element', 'HTMLElement', 'HTMLIFrameElement', 'Node']) Object.defineProperty(globalThis, key, { configurable: true, value: key === 'window' ? dom.window : (dom.window as any)[key] });
const { createRoot } = await import('react-dom/client'), { lazy, RETRY_AFTER_MS } = await import('../src/platform/lazyView');
class Boundary extends Component<{ children: ReactNode }> { state = { failed: '' }; static getDerivedStateFromError(error: Error) { return { failed: error.message }; } render() { return this.state.failed ? h('i', null, this.state.failed) : this.props.children; } }
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const show = (View: any) => { const host = document.body.appendChild(document.createElement('div')), root = createRoot(host, { onCaughtError() {} }); root.render(h(Boundary, null, h(Suspense, { fallback: h('em') }, h(View)))); return { host, close: () => root.unmount() }; };

for (const placeholder of [0, 200]) {
  let reads = 0, there = false;
  const View = lazy(async () => { reads++; await wait(3); if (!there) throw Error('gone'); return { default: () => h('b', null, 'here') }; }, placeholder);
  const first = show(View); await wait(500);
  assert.equal(first.host.textContent, 'gone', `the error page shows (placeholder after ${placeholder} ms)`); assert.equal(reads, 1, `one read (placeholder after ${placeholder} ms)`);
  first.close(); await wait(RETRY_AFTER_MS + 50); there = true;
  const second = show(View); await wait(500); assert.equal(second.host.textContent, 'here', 'a later opening tries again'); assert.equal(reads, 2); second.close();
}
process.exit(0);
