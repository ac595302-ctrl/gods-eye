import assert from 'node:assert/strict';
import { test } from 'node:test';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { Article } from '../src/store/useNewsStore';

test('For You adopts waiting articles, keeps them on a stale refresh and reconciles slow publishers', { timeout: 10_000 }, async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost', pretendToBeVisual: true });
  const calls: Array<{ query: URLSearchParams; init: RequestInit; resolve(response: Response): void }> = [];
  const fetch = (url: string, init: RequestInit) => new Promise<Response>(resolve => {
    const target = new URL(url, 'http://localhost');
    assert.equal(target.pathname, '/api/news/feed');
    calls.push({ query: target.searchParams, init, resolve });
  });
  class Observer { observe() {} disconnect() {} }
  const globals = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    localStorage: dom.window.localStorage, HTMLElement: dom.window.HTMLElement, IntersectionObserver: Observer,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true, fetch };
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const originalSet = dom.window.setTimeout, originalClear = dom.window.clearTimeout;
  const retries = new Map<number, () => void>(); let next = 90_000;
  dom.window.setTimeout = ((callback: TimerHandler, delay?: number, ...args: any[]) => {
    if (delay === 3000 && typeof callback === 'function') {
      const id = next++; retries.set(id, callback as () => void); return id;
    }
    return originalSet.call(dom.window, callback, delay, ...args);
  }) as typeof dom.window.setTimeout;
  dom.window.clearTimeout = ((id: number) => { if (!retries.delete(id)) originalClear.call(dom.window, id); }) as typeof dom.window.clearTimeout;
  const [{ createRoot }, { default: Widget }, { useNewsStore }, rules, { useForYouEdition }, { ScreenShownContext }, { WidgetInViewContext }, { useForYouStore }] = await Promise.all([
    import('react-dom/client'), import('../src/features/global-feed/widgets/ForYouSignalsWidget'),
    import('../src/store/useNewsStore'), import('../src/features/global-feed/runtime/feedRules'),
    import('../src/features/global-feed/runtime/for-you/useForYouEdition'), import('../src/platform/sessions/screenShown'),
    import('../src/platform/widgets/inView'), import('../src/store/useForYouStore'),
  ]);
  localStorage.setItem(rules.GLOBAL_FEED_RULES_STORAGE, JSON.stringify({ blockedSourceIds: ['blocked'], blockedKeywords: ['excluded'] }));
  const key = rules.globalFeedCacheKey('ALL', 'default', 'any', rules.readFeedRules());
  const now = Date.now(), date = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const article = (id: string, minutes: number): Article => ({
    id, title: 'Port update ' + id, contentSnippet: 'Shipping report', source: 'Daily', language: 'en',
    link: 'https://daily.test/' + id, pubDate: date(minutes), image: '', category: 'WORLD',
  });
  const old = article('evening', 244), fresh = Array.from({ length: 37 }, (_, i) => article(String(i + 1), i + 1));
  const excluded = [{ ...article('blocked', 0.1), source: 'Blocked' }, article('excluded', 0.1),
    { ...article('French', 0.1), language: 'fr' }, article('tomorrow', -100)];
  const store = useNewsStore.getState();
  store.setGlobalFeedPage(key, 'ALL', 0, [old], { hasMore: true, nextPage: 1, generatedAt: date(5), background: true });
  const root = createRoot(document.getElementById('root')!);
  const oldPool = [old];
  function HiddenFeed() { useForYouEdition(oldPool, true); return null; }
  const render = (refreshKey: number, visible = true) => act(async () => root.render(<>
    <ScreenShownContext.Provider value={false}><HiddenFeed /></ScreenShownContext.Provider>
    <WidgetInViewContext.Provider value={visible}>
      <Widget variant="detail" refreshKey={refreshKey} onOpen={() => {}} />
    </WidgetInViewContext.Provider>
  </>));
  const reply = (index: number, articles: Article[], refreshing = false, generatedAt = date(0)) => act(async () => {
    calls[index].resolve(Response.json({ articles, generatedAt, diagnostics: { refreshing }, posts: [article('post', 0)] }));
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  const lead = () => document.querySelector('.cw-lead h3')?.textContent;
  const updates = () => document.querySelector<HTMLButtonElement>('.cw-link.is-new');
  try {
    await render(0);
    assert.equal(lead(), old.title);
    assert.equal(calls.length, 0, 'a current, complete shared first page needs no duplicate request');
    await act(async () => store.setGlobalNews([...excluded, ...fresh.slice().reverse()], 'TECH'));
    assert.equal(lead(), old.title);
    assert.equal(updates()?.textContent, '37 new stories');
    await act(async () => updates()!.click());
    assert.equal(lead(), fresh[0].title);
    assert.equal(updates(), null);
    await render(1);
    assert.deepEqual(Object.fromEntries(calls[0].query), {
      topic: 'ALL', page: '0', pageSize: '36', region: 'default', language: 'any',
      excludeSources: 'blocked', excludeKeywords: 'excluded', refresh: '1',
    });
    assert.equal(calls[0].init.cache, 'no-store');
    await reply(0, [old], true);
    assert.equal(lead(), fresh[0].title);
    assert.equal(retries.size, 1);
    let hidden = true;
    Object.defineProperty(document, 'hidden', { get: () => hidden });
    const [id, retry] = [...retries.entries()][0]; retries.delete(id);
    await act(async () => retry());
    assert.equal(calls.length, 1);
    hidden = false;
    await act(async () => { document.dispatchEvent(new dom.window.Event('visibilitychange')); });
    assert.equal(calls.length, 2);
    assert.equal(calls[1].query.get('refresh'), null, 'read the original session without forcing another one');
    assert.equal(calls[1].init.cache, 'no-cache');
    const late = article('late', 0.5);
    await reply(1, [old, ...excluded, late]);
    assert.equal(lead(), late.title);
    assert.equal(updates(), null, 'no second click to adopt the final result of an explicit refresh');
    assert.equal(retries.size, 0);
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Refresh For You"]')!.click());
    await reply(2, [old], false, date(10));
    assert.equal(lead(), late.title);
    assert.equal(document.querySelector('.cw-note')?.textContent, 'Kept newer stories');
    assert.ok(useNewsStore.getState().globalFeedPages[key].pages['0'].some(item => item.id === late.id));
    await render(2);
    await render(3);
    assert.equal(calls[3].init.signal?.aborted, true);
    const latest = article('latest', 0.2);
    await reply(4, [latest]);
    await reply(3, [old]);
    assert.equal(lead(), latest.title, 'a superseded socket cannot overwrite the winning result');
    assert.equal(calls.length, 5);
    // An ordinary cold check can also return a preview. The board removes
    // visibility while covered, then restores the same widget on return.
    await render(3, false);
    await act(async () => useNewsStore.setState({ globalFeedPages: {}, globalNews: {} }));
    await render(3);
    assert.equal(calls[5].query.get('refresh'), null);
    await reply(5, [old], true);
    assert.equal(lead(), latest.title);
    assert.equal(retries.size, 1);
    await render(3, false);
    assert.equal(retries.size, 0);
    await render(3);
    assert.equal(calls[6].query.get('refresh'), null);
    const final = article('final', 0.05);
    await reply(6, [final, old]);
    assert.equal(lead(), final.title, 'the completed cold window replaces its preview automatically');
    await act(async () => useForYouStore.getState().setGlobalKeywords(['evening']));
    assert.equal(lead(), old.title, 'an explicit interest also filters retained stories');
    await act(async () => useForYouStore.getState().resetGlobal());
    assert.equal(lead(), final.title);
    await render(4);
    await reply(7, [old, ...excluded]);
    assert.equal(lead(), final.title);
    assert.equal(document.querySelector('.cw-note')?.textContent, 'Kept newer stories');
    await render(5);
    await act(async () => { calls[8].resolve(new Response(null, {status: 503})); });
    assert.equal(lead(), final.title);
    assert.equal(document.querySelector('.cw-note')?.textContent, 'Check failed · stories kept');
    assert.equal(calls.length, 9);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
