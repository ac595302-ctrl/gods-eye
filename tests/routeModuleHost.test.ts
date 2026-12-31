import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import RouteModuleHost, { ROUTE_SLOW_LOAD_MS } from '../src/components/errors/RouteModuleHost';
import type { RouteLoader, RouteModule } from '../src/platform/featureRuntimeRegistry';

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
const keys = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const timers = new Map<number, { callback: () => void; ms: number }>();
let timerId = 0;
dom.window.setTimeout = ((callback: () => void, ms: number) => {
  timers.set(++timerId, { callback, ms });
  return timerId;
}) as typeof dom.window.setTimeout;
dom.window.clearTimeout = (id: number) => { timers.delete(id); };
const { createRoot } = await import('react-dom/client');
const container = dom.window.document.getElementById('root')!;
const caught: unknown[] = [];
const root = createRoot(container, { onCaughtError: error => { caught.push(error); } });
const h = React.createElement;
const render = (routeId: string, load: RouteLoader) => act(async () => {
  root.render(h(MemoryRouter, null,
    h('input', { id: 'outside-draft', defaultValue: 'original draft' }),
    h(RouteModuleHost, { routeId, load }),
  ));
});
const clickRetry = () => act(async () => {
  const button = container.querySelector('button');
  assert.equal(button?.textContent, 'Retry feature');
  button!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
});

try {
  let calls = 0;
  const recovered = () => h('p', null, 'Recovered feature');
  const flaky: RouteLoader = () => ++calls === 1
    ? Promise.reject(new Error('private provider detail'))
    : Promise.resolve({ default: recovered });
  await render('notepad', flaky);
  assert.equal(calls, 1);
  assert.match(container.querySelector('[role="alert"]')?.textContent || '', /This feature couldn’t load/);
  assert.doesNotMatch(container.textContent || '', /private provider detail/);
  assert.equal(container.querySelector('a')?.getAttribute('href'), '/dashboard');
  const draft = container.querySelector<HTMLInputElement>('#outside-draft')!;
  draft.value = 'unsaved work elsewhere';
  await clickRetry();
  assert.equal(calls, 2, 'retry must instantiate a fresh lazy type instead of replaying a cached rejection');
  assert.match(container.textContent || '', /Recovered feature/);
  assert.equal(container.querySelector('#outside-draft'), draft, 'recovery must not remount the surrounding app');
  assert.equal(draft.value, 'unsaved work elsewhere');
  assert.equal(container.querySelector('[role="alert"]'), null);
  assert.equal(timers.size, 0);

  let crash = true;
  const component = () => { if (crash) throw new Error('render failed'); return h('p', null, 'Render recovered'); };
  const renderLoader = async () => ({ default: component });
  await render('analytics', renderLoader);
  assert.ok(container.querySelector('[role="alert"]'));
  crash = false;
  await clickRetry();
  assert.match(container.textContent || '', /Render recovered/);

  await render('failed', async () => { throw new Error('other failed route'); });
  assert.ok(container.querySelector('[role="alert"]'));
  await render('healthy', async () => ({ default: recovered }));
  assert.equal(container.querySelector('[role="alert"]'), null, 'route changes reset only the route error state');

  let release!: (module: RouteModule) => void;
  const slow: RouteLoader = () => new Promise(resolve => { release = resolve; });
  await render('slow', slow);
  assert.equal(container.querySelector('[role="status"]'), null, 'a quick load shows no notice');
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 240)); });
  assert.match(container.querySelector('[role="status"]')?.textContent || '', /Opening…/);
  assert.doesNotMatch(container.textContent || '', /longer than usual/);
  assert.equal(timers.size, 1);
  await act(async () => {
    for (const [id, timer] of timers) {
      assert.equal(timer.ms, ROUTE_SLOW_LOAD_MS);
      timers.delete(id);
      timer.callback();
    }
  });
  assert.match(container.textContent || '', /longer than usual/);
  await act(async () => { release({ default: recovered }); });
  assert.match(container.textContent || '', /Recovered feature/);
  assert.equal(container.querySelector('[role="status"]'), null, 'slow feedback must not abandon a valid pending module');

  let releaseAbandoned!: (module: RouteModule) => void;
  await render('abandoned', () => new Promise(resolve => { releaseAbandoned = resolve; }));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 240)); });
  assert.equal(timers.size, 1);
  await render('replacement', async () => ({ default: () => h('p', null, 'Replacement feature') }));
  assert.equal(timers.size, 0, 'navigation clears the pending loading timer');
  await act(async () => { releaseAbandoned({ default: recovered }); });
  assert.match(container.textContent || '', /Replacement feature/);
  assert.doesNotMatch(container.textContent || '', /Recovered feature/);
  assert.equal(draft.value, 'unsaved work elsewhere');
  assert.equal(caught.length, 3, 'all expected import/render failures were contained');

  let warmCalls = 0;
  const warmLoader: RouteLoader = async () => { warmCalls++; return { default: recovered }; };
  await render('warm', warmLoader);
  await render('elsewhere', async () => ({ default: () => h('p', null, 'Elsewhere') }));
  await render('warm', warmLoader);
  assert.equal(warmCalls, 1, 'Warm navigation shares the resolved lazy owner instead of recreating it.');
  assert.equal(container.querySelector('[role="status"]'), null);
  const preloaded = Object.assign(async () => { throw new Error('Ready module should not be requested again'); }, { peek: () => ({default: recovered}) });
  await render('intent-preloaded', preloaded);
  assert.match(container.textContent || '', /Recovered feature/);
  assert.equal(container.querySelector('[role="alert"]'), null);
} finally {
  await act(async () => root.unmount());
  assert.equal(timers.size, 0);
  dom.window.close();
  for (const key of keys) {
    const descriptor = previous.get(key);
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
}
console.log('Route module failure, retry, isolation and slow-load contracts passed.');
