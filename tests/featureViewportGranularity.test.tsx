import React, { act } from 'react';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createFeatureViewport, FeatureViewportContext } from '../src/platform/FeatureViewport';
import { useCompactViewport } from '../src/hooks/useCompactViewport';
const dom = new JSDOM('<div id="root"></div>');
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })) {
  previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key)); Object.defineProperty(globalThis, key, { value, configurable: true });
}
Object.assign(dom.window, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
const { createRoot } = await import('react-dom/client'); const root = createRoot(dom.window.document.getElementById('root')!);
const viewport = createFeatureViewport(800); let renders = 0;
function Consumer() { renders++; return <output>{String(useCompactViewport())}</output>; }
try {
  await act(async () => root.render(<FeatureViewportContext.Provider value={viewport}><Consumer /></FeatureViewportContext.Provider>));
  const baseline = renders;
  for (let width = 799; width >= 600; width--) await act(async () => viewport.update(width));
  assert.equal(renders, baseline, '200 resize pixels inside one breakpoint do not rerender the feature.');
  await act(async () => viewport.update(950));
  assert.equal(renders, baseline + 1); assert.equal(dom.window.document.querySelector('output')!.textContent, 'false');
} finally {
  await act(async () => root.unmount()); for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
  } dom.window.close();
}
console.log('Host resize consumers render at layout breakpoints, not every pixel.');
