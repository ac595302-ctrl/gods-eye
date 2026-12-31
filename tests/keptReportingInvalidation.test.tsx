import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { ScreenShownContext } from '../src/platform/sessions/screenShown';
import { useKeptReporting } from '../src/features/world-map/ui/useKeptReporting';
import { notifyWorldMemoryRevoked } from '../src/features/unified-memory/runtime/worldMemoryInvalidation';

const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost:3000/', pretendToBeVisual: true });
const globals = ['window', 'document', 'HTMLElement', 'CustomEvent', 'BroadcastChannel', 'fetch', 'IS_REACT_ACT_ENVIRONMENT'] as const;
const previous = new Map(globals.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
class Channel {
  static open = new Set<Channel>();
  listeners = new Set<(event: MessageEvent) => void>();
  constructor(readonly name: string) { Channel.open.add(this); }
  addEventListener(_name: string, callback: (event: MessageEvent) => void) { this.listeners.add(callback); }
  removeEventListener(_name: string, callback: (event: MessageEvent) => void) { this.listeners.delete(callback); }
  postMessage(data: unknown) { for (const channel of Channel.open) if (channel !== this && channel.name === this.name) for (const callback of channel.listeners) callback({ data } as MessageEvent); }
  close() { Channel.open.delete(this); }
}
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
  CustomEvent: dom.window.CustomEvent, BroadcastChannel: Channel, IS_REACT_ACT_ENVIRONMENT: true }))
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
Object.defineProperty(dom.window, 'BroadcastChannel', { value: Channel, configurable: true });
// Drive the map window's short coalescing timer without delaying React or
// assuming that wall-clock time has elapsed when act() flushes a render.
const originalSet = dom.window.setTimeout, originalClear = dom.window.clearTimeout;
const scheduled = new Map<number, () => void>();
let nextTimer = 10000;
dom.window.setTimeout = ((callback: TimerHandler, ms?: number, ...args: unknown[]) => {
  if (ms !== 24 || typeof callback !== 'function') return originalSet.call(dom.window, callback, ms, ...args);
  const timer = ++nextTimer;
  scheduled.set(timer, () => callback(...args));
  return timer;
}) as typeof dom.window.setTimeout;
dom.window.clearTimeout = ((id: number) => {
  if (!scheduled.delete(id)) originalClear.call(dom.window, id);
}) as typeof dom.window.clearTimeout;
const flushRead = async () => {
  assert.equal(scheduled.size, 1, 'one pending check per invalidation burst');
  await act(async () => {
    const pending = [...scheduled.values()];
    scheduled.clear();
    for (const read of pending) read();
  });
  assert.equal(scheduled.size, 0);
};
const calls: Array<{ url: string; signal: AbortSignal; answer(value: Response): void }> = [];
Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: (url: string, init: RequestInit) => new Promise<Response>(resolve => {
  calls.push({ url: String(url), signal: init.signal!, answer: resolve });
}) });
const report = (title: string, sourceId: string | null) => ({ id: 'one', title, link: 'https://fixture.test/one', source: 'Fixture',
  pubDate: '2026-01-01T12:00:00Z', contentSnippet: 'Source report.', image: '', canonicalArticleId: 'article-one',
  canonicalRevisionId: 'revision-one', mapMemorySourceId: sourceId });
const reply = async (index: number, articles: unknown[]) => {
  await act(async () => { calls[index].answer(Response.json({ articles, nextOffset: null })); await new Promise(resolve => setTimeout(resolve, 0)); });
};
const scoped = (ids: string[], kind?: string) => new dom.window.CustomEvent('world-memory:invalidated', { detail: {
  type: 'invalidated', version: 1, at: Date.now(), scope: 'sources', sourceIds: ids, ...(kind ? { kind } : {}) } });
let current!: ReturnType<typeof useKeptReporting>;
function View({ shown }: { shown: boolean }) { return <ScreenShownContext.Provider value={shown}><Hook/></ScreenShownContext.Provider>; }
function Hook() { current = useKeptReporting(); return <output>{current.articles.map(article => article.title).join(',')}</output>; }
let root = createRoot(dom.window.document.getElementById('root')!);
const render = (shown: boolean) => act(async () => { root.render(<View shown={shown}/>); await Promise.resolve(); });
try {
  await render(true);
  assert.equal(calls.length, 1); assert.match(calls[0].url, /mapInvalidation=1/);
  await reply(0, [report('Original', 'source-one')]);
  assert.deepEqual(current.articles.map(article => article.title), ['Original']);
  assert.equal('mapMemorySourceId' in current.articles[0], false, 'source identity remains hook-private');

  await act(async () => { for (let i = 0; i < 20; i++) dom.window.dispatchEvent(scoped(['unrelated-' + i])); await Promise.resolve(); });
  assert.equal(calls.length, 1, 'unrelated ordinary ingest does not recheck known sources');
  assert.equal(current.articles[0].title, 'Original');
  await act(async () => { dom.window.dispatchEvent(scoped(['source-one'])); dom.window.dispatchEvent(scoped(['source-one'])); });
  assert.equal(current.articles.length, 0, 'a changed source is retired before the check');
  assert.equal(calls.length, 1, 'retirement precedes the deferred read');
  const otherWindow = new Channel('wm-ingest-v1');
  await act(async () => { otherWindow.postMessage({ type: 'invalidated' }); });
  otherWindow.close();
  await flushRead();
  assert.equal(calls.length, 2, 'local burst and the adjacent cross-window notice share one check');
  const old = calls[1];
  await act(async () => { dom.window.dispatchEvent(new dom.window.Event('world-memory:invalidated')); });
  assert.equal(old.signal.aborted, true, 'a later withdrawal cancels the old generation');
  assert.equal(calls.length, 2, 'cancel immediately, without waiting for the coalesced read');
  await flushRead();
  assert.equal(calls.length, 3);
  await reply(1, [report('Obsolete', 'source-one')]);
  await reply(2, []);
  assert.deepEqual(current.articles, [], 'an obsolete answer cannot restore withdrawn reporting');

  await act(async () => { dom.window.dispatchEvent(scoped(['wm_news_new_revision'])); });
  await flushRead();
  assert.equal(calls.length, 4, 'a new canonical revision can replace a different source ID');
  await reply(3, [report('Corrected', 'source-two')]);
  assert.equal(current.articles[0].title, 'Corrected');
  await act(async () => { dom.window.dispatchEvent(scoped(['other-source'], 'policy')); });
  assert.equal(current.articles.length, 0, 'policy changes can affect linked records');
  await flushRead();
  assert.equal(calls.length, 5);
  const mapReceipts = ['wm_regional_news_region_caribbean', 'wm_regional_news_region_oceania', 'wm_app_data_world-map-views_fixture'];
  await act(async () => { dom.window.dispatchEvent(scoped(mapReceipts)); });
  assert.equal(calls[4].signal.aborted, false, 'a regional sweep receipt cannot withdraw a publication while the page is loading');
  await reply(4, [report('Untracked legacy', null)]);
  const epoch = current.epoch;
  await act(async () => { dom.window.dispatchEvent(scoped(mapReceipts)); });
  assert.equal(current.epoch, epoch, 'a map session receipt keeps the same generation even with missing source identifiers');
  assert.equal(current.articles[0].title, 'Untracked legacy');
  assert.equal(scheduled.size, 0);
  await act(async () => { dom.window.dispatchEvent(scoped(['some-source'])); });
  await flushRead();
  assert.equal(calls.length, 6, 'an untracked source never justifies skipping a check');
  await reply(5, [report('Current', 'source-two')]);

  await act(async () => { dom.window.dispatchEvent(scoped([...mapReceipts, 'wm_news_update'])); });
  assert.equal(current.articles.length, 0, 'mixed batches still retire the old projection');
  await flushRead();
  await reply(6, [report('Current', 'source-two')]);
  await act(async () => { dom.window.dispatchEvent(scoped(mapReceipts, 'policy')); });
  assert.equal(current.articles.length, 0, 'policy always rechecks');
  await flushRead();
  await reply(7, [report('Current', 'source-two')]);

  await render(false);
  const before = calls.length;
  const observer = new Channel('wm-ingest-v1'); const messages: unknown[] = [];
  observer.addEventListener('message', event => messages.push(event.data));
  await act(async () => { notifyWorldMemoryRevoked(); });
  assert.equal(messages.length, 1, 'a revocation is broadcast once without echo');
  assert.deepEqual(Object.keys(messages[0] as object).sort(), ['at', 'type'], 'cross-window notification contains no record identity');
  observer.close();
  assert.equal(current.articles.length, 0, 'cross-window withdrawal retires the hidden copy');
  assert.equal(scheduled.size, 0, 'hidden views schedule no work');
  assert.equal(calls.length, before, 'hidden views do no read work');
  await render(true);
  assert.equal(calls.length, before + 1, 'returning performs one current check');
  await reply(before, []);
  await act(async () => { dom.window.dispatchEvent(new dom.window.Event('world-memory:invalidated')); });
  assert.equal(scheduled.size, 1);
  await act(async () => root.unmount());
  assert.equal(scheduled.size, 0, 'unmount cancels a pending check');
  root = createRoot(dom.window.document.getElementById('root')!);
  await render(true);
  assert.equal(current.articles.length, 0, 'remount never reuses an old authority copy');
  assert.equal(calls.length, before + 2);
} finally {
  await act(async () => root.unmount());
  for (const [key, descriptor] of previous) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete (globalThis as any)[key];
  dom.window.setTimeout = originalSet; dom.window.clearTimeout = originalClear;
  dom.window.close();
}
console.log('Kept reporting invalidation: checked sources, corrections, revocation, stale answers, bursts, hidden views and remount.');
