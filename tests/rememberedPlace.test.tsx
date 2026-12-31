import assert from 'node:assert/strict';
import React, { act, useRef } from 'react';
import { JSDOM } from 'jsdom';
import { test } from 'node:test';
import { isText, oneOf, readPlace, writePlace } from '../src/platform/rememberedPlace';

// Owner, 6 Dec 2026: "make sure that every app feature saves your last view/status whenever u leave it and come back".
// A feature's route unmounts when another feature opens; its place is kept for the window and comes back on return.

function memoryStorage() {
  const items = new Map<string, string>();
  return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => { items.set(key, value); }, removeItem: (key: string) => { items.delete(key); }, items };
}

test('a place is read back only when it is still a value the feature accepts', () => {
  const storage = memoryStorage();
  writePlace('demo:tab', 'catalog', storage);
  assert.equal(readPlace('demo:tab', oneOf(['catalog', 'graph'] as const), storage), 'catalog');
  assert.equal(readPlace('demo:tab', oneOf(['graph'] as const), storage), undefined, 'a tab that no longer exists is ignored');
  storage.setItem('gods-eye:place:demo:broken', '{not json');
  assert.equal(readPlace('demo:broken', isText, storage), undefined);
  writePlace('demo:tab', undefined, storage);
  assert.equal(storage.items.has('gods-eye:place:demo:tab'), false, 'undefined forgets the place');
});

async function withDom(run: (dom: JSDOM, render: (node: React.ReactNode) => Promise<void>, unmount: () => Promise<void>) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost/', pretendToBeVisual: true });
  const keys = ['window', 'document', 'HTMLElement', 'sessionStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const previous = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const values = { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, sessionStorage: dom.window.sessionStorage, requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window), cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true };
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  try {
    const { createRoot } = await import('react-dom/client');
    let root = createRoot(dom.window.document.getElementById('root')!);
    const render = async (node: React.ReactNode) => { await act(async () => { root.render(node); }); };
    const unmount = async () => { await act(async () => root.unmount()); root = createRoot(dom.window.document.getElementById('root')!); };
    await run(dom, render, unmount);
    await unmount();
  } finally {
    for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete (globalThis as Record<string, unknown>)[key]; }
  }
}

test('a feature returns to its last view after another feature was open, unless a launch asks for a view', async () => {
  await withDom(async (dom, render, unmount) => {
    const { useRememberedState } = await import('../src/platform/rememberedPlace');
    let choose: (tab: 'chat' | 'canvas' | 'state') => void = () => undefined;
    function Feature({ explicit }: { explicit?: boolean }) {
      const [tab, setTab] = useRememberedState<'chat' | 'canvas' | 'state'>('demo:view', 'chat', oneOf(['chat', 'canvas', 'state'] as const), explicit);
      choose = setTab;
      return <output>{tab}</output>;
    }
    const shown = () => dom.window.document.querySelector('output')?.textContent;
    await render(<Feature />);
    assert.equal(shown(), 'chat');
    await act(async () => choose('canvas'));
    await unmount();
    await render(<Feature />);
    assert.equal(shown(), 'canvas', 'the view comes back after the route unmounted');
    await unmount();
    await render(<Feature explicit />);
    assert.equal(shown(), 'chat', 'an explicit launch starts from its own view');
  });
});

test('a scroll position comes back to the same content once it is tall enough, and the operator can take over', async () => {
  await withDom(async (dom, render, unmount) => {
    const { useRememberedScroll } = await import('../src/platform/rememberedScroll');
    let room = 0;
    function List({ at }: { at: string }) {
      const ref = useRef<HTMLDivElement | null>(null);
      useRememberedScroll('demo:scroll', at, ref);
      return <div ref={(node) => {
        ref.current = node;
        if (node && !Object.getOwnPropertyDescriptor(node, 'scrollHeight')) {
          Object.defineProperty(node, 'scrollHeight', { configurable: true, get: () => 400 + room });
          Object.defineProperty(node, 'clientHeight', { configurable: true, get: () => 400 });
        }
      }} />;
    }
    const frame = () => act(async () => { await new Promise((resolve) => dom.window.setTimeout(resolve, 40)); });
    dom.window.sessionStorage.setItem('gods-eye:place:demo:scroll', JSON.stringify({ at: 'feed:WORLD:0', top: 900 }));
    await render(<List at="feed:WORLD:0" />);
    const list = () => dom.window.document.querySelector('#root > div') as HTMLDivElement;
    await frame();
    assert.equal(list().scrollTop, 0, 'nothing to scroll yet: the cards have not arrived');
    room = 1200;
    await frame();
    assert.equal(list().scrollTop, 900, 'the place comes back once the cards are there');
    await unmount();

    // Other content (another topic or page) starts at the top.
    await render(<List at="feed:SPORTS:0" />);
    await frame();
    assert.equal(list().scrollTop, 0);
    await unmount();

    // The operator's own input stops the restore.
    room = 0;
    await render(<List at="feed:WORLD:0" />);
    list().dispatchEvent(new dom.window.Event('wheel'));
    room = 1200;
    await frame();
    assert.equal(list().scrollTop, 0, 'a wheel turn during loading wins over the remembered place');
  });
});
