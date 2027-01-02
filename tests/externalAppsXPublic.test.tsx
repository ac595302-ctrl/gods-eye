import { registerHooks } from 'node:module';
registerHooks({ load(url, context, next) { return url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context); } });
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
const {default: XPublicWorkspace} = await import('../src/features/external-apps/ui/XPublicWorkspace');

const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', {
  url: 'http://localhost:3000/', pretendToBeVisual: true,
});
const observations = new Set<Element>();
let observerCallback: IntersectionObserverCallback | undefined;
let activeObserver: IntersectionObserver;
class FixtureObserver {
  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    assert.equal(options?.threshold, 0.6);
    observerCallback = callback;
    activeObserver = this as unknown as IntersectionObserver;
  }
  observe(element: Element) { observations.add(element); }
  disconnect() { observations.clear(); }
}
const replacements = {
  window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
  localStorage: dom.window.localStorage, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent,
  IntersectionObserver: FixtureObserver, IS_REACT_ACT_ENVIRONMENT: true,
};
const previous = new Map(Object.keys(replacements).concat('fetch').map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(replacements)) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const post = (id: string, text: string, objectId?: string) => ({
  id, text, handle: 'fixture', publisher: 'Fixture desk', platform: 'x', url: 'https://x.com/fixture/status/' + id,
  createdAt: '2026-10-11T12:00:00Z', likes: 0, reposts: 0, replies: 0, objectId,
});
let posts = [post('101', 'First source'), post('102', 'Second source'), post('103', 'Unseen source')];
const source = { handle: 'fixture', name: 'Fixture desk' };
let billed = 0, followed = false;
const requests: string[] = [], seen: string[][] = [];
globalThis.fetch = async (input, init) => {
  const url = String(input);
  requests.push(url);
  if (url === '/api/social/x') return Response.json({ on: true, sources: [source], people: [], revision: 1 });
  if (url.startsWith('/api/social/bluesky?')) {
    const params = new URL(url, 'http://localhost').searchParams;
    assert.equal(params.get('networks'), 'x'); assert.equal(params.get('view'), 'newest');
    return Response.json({ x: { state: 'ready' }, posts: followed ? posts.slice(0, 1) : posts, pages: 1 });
  }
  if (url === '/api/social/x/people/local') {
    followed = true;
    return Response.json({ on: true, sources: [source], people: [source], revision: 2 });
  }
  if (url === '/api/social/x/enhance') {
    assert.deepEqual(JSON.parse(String(init?.body)), { confirmBilledRead: true, revision: 1, handles: ['fixture'] });
    billed++;
    return Response.json({ checked: 2, added: 0 });
  }
  if (url.startsWith('/api/social/x/following')) return Response.json({ posts, cursor: '30', silent: [] });
  if (url === '/api/social/bluesky/seen') {
    seen.push(JSON.parse(String(init?.body)).ids);
    return Response.json({ accepted: seen.at(-1)?.length });
  }
  throw Error('Unexpected fetch ' + url);
};
const container = dom.window.document.getElementById('root')!;
const root = createRoot(container);
const button = (label: string) => {
  const found = [...container.querySelectorAll('button')].find(item => item.textContent?.includes(label));
  assert.ok(found, label);
  return found;
};
const click = async (label: string) => { await act(async () => { button(label).click(); }); };
const report = (id: string, ratio: number) => {
  const target = [...observations].find(item => item.getAttribute('data-post-id') === id);
  assert.ok(target);
  observerCallback?.([{ target, intersectionRatio: ratio, isIntersecting: ratio > 0 } as IntersectionObserverEntry], activeObserver);
};
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

try {
  await act(async () => { root.render(<XPublicWorkspace active />); });
  assert.equal(requests.length, 2);
  assert.ok(requests[1].includes('networks=x'));
  assert.equal(observations.size, 3, 'no personal follows required');
  assert.equal(container.querySelectorAll('section[aria-label="Public X sources"] input[type=checkbox]:checked').length, 1);
  await click('Enhance with X API');
  assert.match(container.textContent || '', /covers 1 of 1 selected public accounts/);
  await click('Cancel');
  assert.equal(billed, 0);
  await click('Enhance with X API');
  await click('Confirm billed search');
  assert.equal(billed, 1);
  assert.ok(!requests.some(url => url.includes('refresh=')), 'an enhancement does not force another provider round');
  const { followLocalOnX } = await import('../src/features/global-feed/ui/xReading');
  await act(async () => { await followLocalOnX(['fixture']); });
  assert.ok(requests.includes('/api/social/x/following'));
  assert.equal(container.querySelectorAll('[data-post-id="101"]').length, 1);
  assert.equal(observations.size, 3);
  assert.deepEqual(seen, []);
  report('101', 0.9);
  report('103', 0.59);
  await wait(1300);
  await click('Second source');
  assert.deepEqual([...observations].map(element => element.getAttribute('data-post-id')), ['102']);
  report('102', 0.9);
  await wait(3000);
  assert.deepEqual(seen, [['101', '102']], 'only posts seen in list and detail join the shared admission endpoint');
  posts = [post('102', 'Updated second source', 'memory:fixture'), post('103', 'Unseen source')];
  await click('Refresh public posts');
  assert.match(container.textContent || '', /Updated second source/);
  assert.ok(button('Open retained record'));
  posts = [post('103', 'Unseen source')];
  await click('Refresh public posts');
  assert.doesNotMatch(container.textContent || '', /Updated second source/);
  assert.ok(button('Load more'));
  await click('Load more');
  assert.ok(requests.includes('/api/social/x/following?cursor=30'));
  await act(async () => { root.render(<XPublicWorkspace active={false} />); });
  assert.equal(observations.size, 0);
} finally {
  await act(async () => { root.unmount(); });
  dom.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
}
console.log('Public X reports only viewed list/detail posts and refreshes or retires selected records by ID.');
