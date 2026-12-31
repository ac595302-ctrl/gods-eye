import assert from 'node:assert/strict';
import React, { act, useEffect, useState } from 'react';
import { JSDOM } from 'jsdom';
import type { Article } from '../src/store/useNewsStore';

const dom = new JSDOM('<div id="map"></div>', { url: 'http://localhost:3000/', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
  localStorage: dom.window.localStorage, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { createRoot } = await import('react-dom/client');
const { usePrimaryMapNews } = await import('../src/features/world-map/ui/usePrimaryMapNews');
const { WorldMapLiveLayerLoader } = await import('../src/features/world-map/ui/liveLayerLoader');
const { useNewsStore } = await import('../src/store/useNewsStore');
const { clearNewsFeedClientForTests } = await import('../src/utils/newsFeedClient');
const loader = new WorldMapLiveLayerLoader();
const root = createRoot(document.getElementById('map')!);
const layers = { newsWorld: true, newsFinance: true, newsTechnology: true, newsCybersecurity: true };
function Host({ visible = true, askedAt = 0, active = layers }: { visible?: boolean; askedAt?: number; active?: typeof layers }) {
  // As in MapCore, the projection re-renders on every incoming page.
  const reports = useNewsStore(state => state.globalNews);
  const [ready, setPrimarySnapshotReady] = useState(false), [status, setLiveLayerStatus] = useState<string | null>(null);
  useEffect(() => { if (!visible) loader.suspend(); }, [visible]);
  usePrimaryMapNews({ readNews: visible, activeLayers: active, newsAskedAt: askedAt, loader, setPrimarySnapshotReady, setLiveLayerStatus });
  return React.createElement('output', null, `${ready}:${Object.keys(reports).join(',')}:${status ?? ''}`);
}
const report = (topic: string): Article => ({ id: topic, title: `${topic} synthetic public report`, link: `https://example.test/${topic}`,
  source: 'Fixture', contentSnippet: 'Local fixture.', category: topic, pubDate: new Date().toISOString() } as Article);
const requests: { topic: string; answer: (ok: boolean) => void; signal: AbortSignal }[] = [];
let active = 0, peak = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const topic = new URL(String(url), 'http://localhost:3000').searchParams.get('topic')!;
  assert.equal(new Headers(init?.headers).get('X-GodsEye-Feed-Prefetch'), '0');
  assert.equal(new URL(String(url), 'http://localhost:3000').searchParams.get('page'), '0');
  const signal = init!.signal!;
  active++; peak = Math.max(peak, active);
  try {
    return await new Promise<Response>((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      requests.push({ topic, signal, answer: ok => {
        signal.removeEventListener('abort', abort);
        resolve(ok ? Response.json({ articles: [report(topic)] }) : new Response('{}', { status: 503 }));
      } });
    });
  } finally { active--; }
};
const mount = (props = {}) => act(async () => { root.render(React.createElement(Host, props)); });
const names = () => requests.map(request => request.topic);
try {
  await mount();
  assert.deepEqual(names(), ['WORLD', 'FINANCE']);
  await act(async () => useNewsStore.getState().setGlobalNews([report('CYBERSECURITY')], 'CYBERSECURITY'));
  await act(async () => requests[0].answer(false));
  assert.deepEqual(names(), ['WORLD', 'FINANCE', 'TECHNOLOGY']);
  await act(async () => requests[1].answer(true));
  await act(async () => requests[2].answer(true));
  assert.deepEqual(names(), ['WORLD', 'FINANCE', 'TECHNOLOGY'], 'incoming pages cannot restart failed or already-fresh scopes');
  assert.equal(peak, 2);
  assert.match(document.querySelector('output')!.textContent!, /^true:CYBERSECURITY,FINANCE,TECHNOLOGY:/);

  const refresh = Date.now() + 100;
  await mount({ askedAt: refresh });
  assert.deepEqual(names().slice(3), ['WORLD', 'FINANCE']);
  await mount({ visible: false, askedAt: refresh });
  assert.ok(requests.slice(3).every(request => request.signal.aborted));
  assert.equal(active, 0, 'hidden map releases pending requests and does not drain queued topics');
  await mount({ visible: true, askedAt: refresh, active: { ...layers, newsFinance: false } });
  assert.deepEqual(names().slice(5), ['WORLD', 'TECHNOLOGY']);
  await act(async () => requests[5].answer(true));
  assert.deepEqual(names().slice(5), ['WORLD', 'TECHNOLOGY', 'CYBERSECURITY']);
  await act(async () => { requests[6].answer(true); requests[7].answer(true); });
  assert.ok(useNewsStore.getState().globalNews.WORLD?.length);
  assert.equal(peak, 2);
  console.log('Map primary acquisition: three requests for four topics, one source failure, persistent pool, refresh, visibility and re-enable');
} finally {
  await act(async () => root.unmount()); loader.cancelAll(); clearNewsFeedClientForTests();
  globalThis.fetch = originalFetch; dom.window.close();
}
