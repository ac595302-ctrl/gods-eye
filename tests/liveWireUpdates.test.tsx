import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost:3000', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
const [{ createRoot }, { useLiveCanonicalNews }] = await Promise.all([
  import('react-dom/client'), import('../src/features/global-feed/runtime/useLiveCanonicalNews'),
]);
const root = createRoot(dom.window.document.getElementById('root')!);
let reads = 0, label = 'Newest first report';
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  assert.equal(String(input), '/api/news/canonical/live');
  assert.equal(init?.cache, 'no-store');
  reads++;
  return new Response(JSON.stringify({ version: 1, checkedAt: Date.now(), articles: [{ id: label, canonicalRevisionId: label,
    canonicalArticleId: 'publication', title: label, link: 'https://example.test/report', source: 'Example', pubDate: new Date().toISOString() }] }));
};
function Projection({ enabled }: { enabled: boolean }) {
  const state = useLiveCanonicalNews(enabled);
  return <p>{state.articles[0]?.title || 'No current read'}</p>;
}
const wait = () => new Promise(resolve => setTimeout(resolve, 400));
const show = (enabled: boolean) => act(async () => { root.render(<><Projection enabled={enabled} /><Projection enabled={enabled} /></>); });
const changed = () => window.dispatchEvent(new Event('gods-eye:news-changed'));
const text = () => [...dom.window.document.querySelectorAll('p')].map(p => p.textContent);
try {
  await show(true); await act(wait);
  assert.equal(reads, 1, 'two active consumers share one canonical read');
  assert.deepEqual(text(), [label, label]);
  label = 'New edition delivered';
  await act(async () => { changed(); changed(); changed(); await wait(); });
  assert.equal(reads, 2, 'a burst on the existing Alerts connection coalesces');
  assert.deepEqual(text(), [label, label], 'open consumers show the new edition without a manual refresh');
  await show(false); await act(async () => { changed(); await wait(); });
  assert.equal(reads, 2, 'inactive consumers do not maintain live reads');
  label = 'New edition while away';
  await show(true); await act(wait);
  assert.equal(reads, 3);
  assert.deepEqual(text(), [label, label]);
  console.log('Live Wire updates share a bounded local read, coalesce arrivals, and catch up on return.');
} finally { await act(async () => root.unmount()); globalThis.fetch = realFetch; }
