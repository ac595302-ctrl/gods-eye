import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { useAssetMemoryGuard } from '../src/hooks/useAssetMemoryGuard';

const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'https://example.test/' });
const previous: Record<string, PropertyDescriptor | undefined> = {};
for (const key of ['window', 'document', 'MutationObserver', 'Element', 'HTMLImageElement', 'HTMLIFrameElement', 'HTMLVideoElement', 'HTMLAudioElement', 'IS_REACT_ACT_ENVIRONMENT']) {
  previous[key] = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: key === 'IS_REACT_ACT_ENVIRONMENT' ? true : (dom.window as unknown as Record<string, unknown>)[key],
  });
}
let hidden = false;
Object.defineProperty(dom.window.document, 'hidden', { configurable: true, get: () => hidden });
Object.defineProperty(dom.window.document, 'visibilityState', { configurable: true, get: () => hidden ? 'hidden' : 'visible' });

function GuardHost() {
  useAssetMemoryGuard();
  return null;
}

const waitForIdleFallback = () => new Promise((resolve) => setTimeout(resolve, 160));
const rootNode = dom.window.document.getElementById('root');
assert.ok(rootNode);
const rootView = createRoot(rootNode);

try {
  await act(async () => { rootView.render(React.createElement(GuardHost)); });
  const visibleImage = dom.window.document.createElement('img');
  dom.window.document.body.append(visibleImage);
  await waitForIdleFallback();
  assert.equal(visibleImage.dataset.godsEyeAssetGuarded, 'true');

  hidden = true;
  dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
  const hiddenImage = dom.window.document.createElement('img');
  dom.window.document.body.append(hiddenImage);
  await waitForIdleFallback();
  assert.equal(hiddenImage.dataset.godsEyeAssetGuarded, undefined, 'hidden DOM churn performs no global media scan');

  hidden = false;
  dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
  await waitForIdleFallback();
  assert.equal(hiddenImage.dataset.godsEyeAssetGuarded, 'true', 'one resumed idle scan covers media added while hidden');
} finally {
  await act(async () => { rootView.unmount(); });
  dom.window.close();
  for (const [key, descriptor] of Object.entries(previous)) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
}

console.log('Global media observer visibility ownership passed.');
