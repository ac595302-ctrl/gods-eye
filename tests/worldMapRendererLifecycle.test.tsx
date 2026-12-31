import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act, StrictMode, useEffect } from 'react';
import { JSDOM } from 'jsdom';
import { test } from 'node:test';
import { MAP_RENDER_ERROR_MESSAGE, MAP_RENDER_TIMEOUT_MESSAGE, useMapRendererLifecycle } from '../src/features/world-map/ui/useMapRendererLifecycle';

test('renderer failure detaches its children; retry owns fresh callbacks and leaves search available', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
  const globals = new Map(['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const deadlines = new Map<number, () => void>();
  let timerId = 0, mounted = 0, cleaned = 0;
  dom.window.setTimeout = ((callback: () => void) => { deadlines.set(++timerId, callback); return timerId; }) as typeof dom.window.setTimeout;
  dom.window.clearTimeout = (id: number) => { deadlines.delete(id); };
  let current!: ReturnType<typeof useMapRendererLifecycle>;
  function Renderer() {
    useEffect(() => { mounted++; return () => { cleaned++; }; }, []);
    return React.createElement('div', { 'data-renderer': true });
  }
  function Harness() {
    current = useMapRendererLifecycle();
    return React.createElement(React.Fragment, null,
      React.createElement('input', { 'aria-label': 'Search map and app data', defaultValue: 'Austin' }),
      !current.issue && React.createElement(Renderer, { key: current.attempt }),
      current.issue && React.createElement('p', { role: 'status' }, current.issue));
  }
  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  let unmounted = false;
  try {
    await act(async () => root.render(React.createElement(StrictMode, null, React.createElement(Harness))));
    assert.equal(deadlines.size, 1, 'StrictMode leaves exactly one owned deadline');
    assert.equal(mounted - cleaned, 1);
    const search = container.querySelector('input');
    const first = current;
    await act(async () => { const [id, callback] = [...deadlines][0]; deadlines.delete(id); callback(); });
    assert.equal(current.issue, MAP_RENDER_TIMEOUT_MESSAGE);
    assert.equal(container.querySelector('[data-renderer]'), null);
    assert.equal(mounted - cleaned, 0, 'renderer cleanup runs on deadline failure');
    assert.strictEqual(container.querySelector('input'), search, 'search is not remounted or erased');
    assert.equal(first.markSteady(), false, 'late steady event cannot clear failure');
    await act(async () => first.fail('late error'));
    assert.equal(current.issue, MAP_RENDER_TIMEOUT_MESSAGE);
    await act(async () => current.retry());
    assert.equal(current.attempt, 1);
    assert.equal(current.issue, '');
    assert.equal(deadlines.size, 1);
    assert.equal(mounted - cleaned, 1);
    await act(async () => { first.fail('previous attempt'); assert.equal(first.markSteady(), false); });
    assert.equal(current.issue, '');
    const second = current;
    await act(async () => assert.equal(second.markSteady(), true));
    assert.equal(deadlines.size, 0, 'ready renderer no longer has a startup timer');
    await act(async () => second.fail(MAP_RENDER_ERROR_MESSAGE));
    assert.equal(current.issue, MAP_RENDER_ERROR_MESSAGE, 'ready renderers can still report actual errors');
    assert.equal(mounted - cleaned, 0);
    await act(async () => current.retry());
    const third = current;
    assert.equal(deadlines.size, 1);
    await act(async () => root.unmount());
    unmounted = true;
    assert.equal(deadlines.size, 0, 'route unmount cancels its deadline');
    assert.equal(mounted, cleaned);
    assert.equal(third.markSteady(), false);
    await act(async () => third.fail('after unmount'));
  } finally {
    if (!unmounted) await act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test('GlobeView removes the actual Map3D subtree on failure without loosening its security policy', () => {
  const source = readFileSync(new URL('../src/features/world-map/ui/components/GlobeView.tsx', import.meta.url), 'utf8');
  assert.match(source, /\{!mapIssue && <Map3D/);
  assert.match(source, /onClick=\{retryMap\}/);
  assert.match(source, /if \(event\.map3d && event\.map3d !== mapRef\.current\?\.map3d\) return;/,
    'ignore callbacks from a replaced Map3D element');
  assert.match(source, /if \(!event\.detail\.isSteady\) \{\s*cameraSteady\.current = false;\s*return;\s*\}\s*if \(!markSteady\(\)\) return;\s*cameraSteady\.current = true;/,
    'movement clears the settled flag and exits before the new scene is recorded');
  assert.match(source, /if \(!markSteady\(\)\) return;/, 'a failed renderer takes no settled view');
  assert.doesNotMatch(source, /setMapIssue|mapReady/);
});
