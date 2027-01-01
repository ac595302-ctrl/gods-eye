import assert from 'node:assert/strict';
import React, { act, useSyncExternalStore } from 'react';
import { JSDOM } from 'jsdom';
import fs from 'node:fs';

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost:3000/' });
const globals = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'];
const previous = new Map(globals.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { createRoot } = await import('react-dom/client');
const { refreshRuntimeEnv, applyRuntimeEnv, getRuntimeEnv, subscribeRuntimeEnv } = await import('../src/features/settings/runtime/environment/runtimeEnv');
const container = dom.window.document.getElementById('root')!;
const root = createRoot(container);
function MapConfigProbe() {
  const key = useSyncExternalStore(subscribeRuntimeEnv, () => getRuntimeEnv('GOOGLE_MAPS_API_KEY'), () => '');
  return <span>{key ? 'Map configuration ready' : 'No map configuration yet'}</span>;
}
let notifications = 0;
const unsubscribe = subscribeRuntimeEnv(() => { notifications += 1; });
try {
  await act(async () => { root.render(<MapConfigProbe />); });
  assert.equal(container.textContent, 'No map configuration yet');
  await act(async () => { applyRuntimeEnv({ VITE_GOOGLE_MAPS_API_KEY: 'public-map-fixture', OPENAI_API_KEY: 'must-not-enter-browser' }); });
  assert.equal(container.textContent, 'Map configuration ready', 'a feature mounted before config arrival updates without a reload');
  assert.equal(getRuntimeEnv('OPENAI_API_KEY'), '');
  assert.equal((dom.window as any).process.env.OPENAI_API_KEY, undefined);
  assert.equal(notifications, 1);
  await act(async () => { applyRuntimeEnv({ VITE_GOOGLE_MAPS_API_KEY: 'public-map-fixture', CLIENT_SECRET: 'ignored' }); });
  assert.equal(notifications, 1, 'unchanged public values and secret-only updates do not cause feature renders');
  await act(async () => { applyRuntimeEnv({ VITE_GOOGLE_MAPS_API_KEY: '' }); });
  assert.equal(container.textContent, 'No map configuration yet', 'clearing Maps setup is reactive too');
  unsubscribe();
  await act(async () => { applyRuntimeEnv({ VITE_GOOGLE_MAPS_API_KEY: 'replacement-fixture' }); });
  assert.equal(notifications, 2, 'unsubscribed listeners do not retain feature instances');
  const originalFetch = globalThis.fetch;
  try {
    let finish!: (response: Response) => void;
    globalThis.fetch = () => new Promise<Response>(resolve => { finish = resolve; });
    const stale = refreshRuntimeEnv();
    await act(async () => {
      applyRuntimeEnv({ VITE_GOOGLE_MAPS_API_KEY: '  freshly-saved  ' });
      finish(Response.json({ VITE_GOOGLE_MAPS_API_KEY: 'old' }));
      await stale;
    });
    assert.equal(getRuntimeEnv('GOOGLE_MAPS_API_KEY'), 'freshly-saved');
  } finally { globalThis.fetch = originalFetch; }
  const source = fs.readFileSync(new URL('../src/features/world-map/ui/index.tsx', import.meta.url), 'utf8');
  assert.match(source, /useSyncExternalStore\(subscribeRuntimeEnv, \(\) => getRuntimeEnv\('GOOGLE_MAPS_API_KEY'\)/);
} finally {
  unsubscribe();
  await act(async () => root.unmount());
  for (const key of globals) {
    const descriptor = previous.get(key);
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  dom.window.close();
}
console.log('Late Maps configuration, reactive clearing, subscription cleanup and secret isolation passed.');
