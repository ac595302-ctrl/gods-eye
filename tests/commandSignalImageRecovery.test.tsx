import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { test } from 'node:test';

test('Command Center keeps stories readable through pending, failed and retried source images', { timeout: 10000 }, async () => {
  const dom = new JSDOM('<div id="lead"></div><div id="side"></div>', { url: 'http://localhost', pretendToBeVisual: true });
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'IntersectionObserver', 'requestAnimationFrame', 'IS_REACT_ACT_ENVIRONMENT'];
  const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const observers: Array<{ target?: Element; retired: boolean; emit(value: boolean): void }> = [];
  class Observer {
    target?: Element; retired = false;
    constructor(readonly callback: (entries: Array<{ isIntersecting: boolean }>) => void) { observers.push(this); }
    observe(target: Element) { this.target = target; }
    disconnect() { this.retired = true; }
    emit(value: boolean) { this.callback([{ isIntersecting: value }]); }
  }
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, IntersectionObserver: Observer, requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const originalSet = dom.window.setTimeout, originalClear = dom.window.clearTimeout;
  const deadlines = new Map<number, () => void>(); let nextDeadline = 90000;
  dom.window.setTimeout = ((callback: TimerHandler, delay?: number, ...args: any[]) => {
    if (delay === 15000 && typeof callback === 'function') { const id = nextDeadline++; deadlines.set(id, callback as () => void); return id; }
    return originalSet.call(dom.window, callback, delay, ...args);
  }) as typeof dom.window.setTimeout;
  dom.window.clearTimeout = ((id: number) => { if (!deadlines.delete(id)) originalClear.call(dom.window, id); }) as typeof dom.window.clearTimeout;
  const [{ createRoot }, { SignalStory }] = await Promise.all([import('react-dom/client'), import('../src/features/global-feed/widgets/ForYouSignalsWidget')]);
  const lead = dom.window.document.getElementById('lead')!, side = dom.window.document.getElementById('side')!;
  const leadRoot = createRoot(lead), sideRoot = createRoot(side);
  const article = { id: 'fixture', title: 'A public source headline', source: 'Fixture News', link: 'https://publisher.test/story', pubDate: '', image: 'https://publisher.test/lead.jpg' } as any;
  const sideArticle = { ...article, id: 'side', link: 'https://publisher.test/side', image: 'https://publisher.test/side.jpg' };
  const enter = async (host: Element) => {
    const observer = observers.find(item => !item.retired && item.target && host.contains(item.target));
    assert.ok(observer); await act(async () => observer.emit(true));
  };
  const rejectProxy = async (host: Element, url: string, small: boolean) => {
    // After a direct failure the app tries the same publisher file via its own bounded image relay.
    assert.equal(host.querySelector('article')?.dataset.picture, 'none');
    assert.equal(host.querySelector('.cw-story-pic')?.getAttribute('aria-hidden'), 'true');
    await enter(host);
    const retry = host.querySelector('.cw-story-pic img');
    assert.ok(retry);
    assert.equal(retry.getAttribute('src'), '/api/connectors/research/image?url=' + encodeURIComponent(url) + (small ? '&size=small' : ''));
    await act(async () => retry.dispatchEvent(new dom.window.Event('error')));
  };
  try {
    await act(async () => { leadRoot.render(<SignalStory item={article} lead onRead={() => {}} />); sideRoot.render(<SignalStory item={sideArticle} onRead={() => {}} />); });
    assert.ok(lead.querySelector('article[data-waiting]'));
    assert.ok(side.querySelector('article[data-waiting]'));
    assert.match(lead.textContent || '', /A public source headline/);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    assert.equal(lead.querySelector('article')?.dataset.picture, 'none', 'slow lead switches to the text-first layout');
    assert.equal(side.querySelector('article')?.dataset.picture, 'none', 'pending side story also uses its full width');
    assert.equal(lead.querySelector('.cw-story-pic')?.getAttribute('aria-hidden'), 'true');
    await enter(lead); await enter(side);
    assert.equal(lead.querySelector('.cw-story-pic img')?.getAttribute('src'), article.image);
    await act(async () => side.querySelector('.cw-story-pic img')!.dispatchEvent(new dom.window.Event('error')));
    await rejectProxy(side, sideArticle.image, true);
    assert.ok(!side.querySelector('.cw-story-pic'), 'a failed side photo releases its space');
    assert.match(side.textContent || '', /A public source headline/);
    const image = lead.querySelector('.cw-story-pic img')!;
    Object.defineProperties(image, { naturalWidth: { configurable: true, value: 1200 }, naturalHeight: { configurable: true, value: 800 } });
    await act(async () => image.dispatchEvent(new dom.window.Event('load')));
    assert.equal(lead.querySelector('article')?.hasAttribute('data-picture'), false, 'the picture layout appears only after a real photo loads');
    await act(async () => leadRoot.render(<SignalStory item={article} lead attempt={1} onRead={() => {}} />));
    assert.ok(lead.querySelector('.cw-story-pic img') === image, 'refresh keeps an already loaded photo in place');
    await act(async () => image.dispatchEvent(new dom.window.Event('error')));
    await rejectProxy(lead, article.image, false);
    assert.ok(!lead.querySelector('.cw-story-pic'));
    await act(async () => leadRoot.render(<SignalStory item={article} lead attempt={2} onRead={() => {}} />));
    assert.equal(lead.querySelector('article')?.dataset.picture, 'none');
    await enter(lead);
    assert.equal(lead.querySelector('.cw-story-pic img')?.getAttribute('src'), article.image, 'explicit refresh retries the same publisher image even after a cached failure');
    const deadline = [...deadlines.values()].at(-1); assert.ok(deadline);
    await act(async () => deadline());
    await rejectProxy(lead, article.image, false);
    assert.ok(!lead.querySelector('.cw-story-pic'), 'a stalled image cannot keep an empty frame');
    for (const flag of [{ privateSourceType: 'email' }, { modelGenerated: true }, { synthetic: true }]) {
      const restricted = { ...article, ...flag, image: 'https://private.test/never-fetch.jpg' };
      await act(async () => leadRoot.render(<SignalStory item={restricted} lead onRead={() => {}} />));
      assert.ok(!lead.querySelector('.cw-story-pic img'), 'restricted metadata cannot initiate a publisher image request');
      assert.equal(lead.querySelector('article')?.dataset.picture, 'none');
    }
    assert.match(lead.textContent || '', /A public source headline/);
  } finally {
    await act(async () => { leadRoot.unmount(); sideRoot.unmount(); });
    dom.window.setTimeout = originalSet; dom.window.clearTimeout = originalClear; dom.window.close();
    for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); }
  }
});
