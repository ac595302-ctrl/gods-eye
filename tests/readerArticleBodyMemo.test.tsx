import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
const dom = new JSDOM('<div id="root"></div>', { url: 'https://app.example.com' });
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
  HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true })) {
  previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { default: DOMPurify } = await import('dompurify');
const sanitize = DOMPurify.sanitize;
let sanitizations = 0;
DOMPurify.sanitize = ((...args: any[]) => { sanitizations++; return Reflect.apply(sanitize, DOMPurify, args); }) as typeof sanitize;
const { default: ArticleBody } = await import('../src/features/article-reader/ui/ReaderArticleBody');
const { createRoot } = await import('react-dom/client');
const root = createRoot(dom.window.document.getElementById('root')!);
const html = '<p>Exact publisher body and closing statement.</p><script>alert(1)</script>';
try {
  for (let tick = 0; tick < 100; tick++) await act(async () => root.render(<div><span>{tick}</span><ArticleBody html={html} className="prose" /></div>));
  assert.equal(sanitizations, 1, 'Repeated analysis updates do not reconstruct the article DOM.');
  assert.equal(dom.window.document.querySelector('script'), null);
  assert.match(dom.window.document.querySelector('.prose')!.textContent!, /Exact publisher body and closing statement/);
  await act(async () => root.render(<ArticleBody html={html + '<p>Publisher update.</p>'} />));
  assert.equal(sanitizations, 2, 'A real source change is sanitized again.');
  // A moved-out window is another document, where lazy pictures would never start loading.
  const other = new JSDOM('<div></div>', { url: 'https://app.example.com' }), moved = createRoot(other.window.document.querySelector('div')!);
  await act(async () => moved.render(<ArticleBody html={'<img src="https://publisher.example/photo.jpg">'} />));
  assert.equal(other.window.document.querySelector('img')!.loading, 'eager');
  await act(async () => moved.unmount()); other.window.close();
} finally {
  await act(async () => root.unmount()); DOMPurify.sanitize = sanitize;
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
  }
  dom.window.close();
}
console.log('100 repeated UI ticks trigger one sanitization; changed content and script safety remain enforced.');
