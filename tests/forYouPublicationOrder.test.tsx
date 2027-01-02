import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { Article } from '../src/store/useNewsStore';

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost:3000', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
  IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
const [{ createRoot }, { useForYouEdition }, { assembleGlobalForYouFeedFromScores }, { mergeDiscoveryArticlePool }] = await Promise.all([
  import('react-dom/client'), import('../src/features/global-feed/runtime/for-you/useForYouEdition'),
  import('../src/features/global-feed/runtime/for-you/forYouFeed'), import('../src/features/global-feed/runtime/for-you/discoveryArticlePool'),
]);
const now = Date.now();
const story = (id: string, minutes?: number, source = 'Daily'): Article => ({
  id, title: 'Port report ' + id, contentSnippet: 'Latest desk reporting', language: 'en', source,
  pubDate: minutes === undefined ? '' : new Date(now - minutes * 60_000).toISOString(),
  image: '', link: 'https://example.test/' + id, category: 'WORLD',
});
const fresh = story('first', 1), next = story('second', 2), third = story('third', 3);
const old = { ...story('old', 240, 'Gazette'), image: 'https://example.test/old.jpg' };
const undated = story('unknown'), future = story('scheduled', -1);
const scored = [old, future, undated, fresh, next, third].map(article => ({ article, score: [old, future, undated].includes(article) ? 100 : 1 }));
assert.deepEqual(assembleGlobalForYouFeedFromScores(scored, 6).map(item => item.id), ['first', 'second', 'third', 'old', 'unknown']);
const stale = { ...old, link: fresh.link + '?utm_source=archive' };
assert.deepEqual(mergeDiscoveryArticlePool([fresh, stale]), [fresh]);
assert.deepEqual(mergeDiscoveryArticlePool([stale, fresh]), [fresh]);
const root = createRoot(document.getElementById('root')!);
function View({ articles, refresh }: { articles: Article[]; refresh: number }) {
  const edition = useForYouEdition(articles, true, refresh);
  return <p>{edition.stories.map(item => item.id).join(',')}|{edition.waiting}</p>;
}
const show = async (articles: Article[], refresh = 0) => {
  await act(async () => root.render(<View articles={articles} refresh={refresh} />));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  return document.querySelector('p')!.textContent;
};
try {
  assert.equal(await show([old, third, future]), 'third,old|0', 'a photo cannot supersede a more recent story');
  assert.equal(await show([fresh, old, third]), 'third,old|1', 'the reader can adopt a new lead even on a short list');
  assert.equal(await show([fresh, old, third], 1), 'first,third,old|0', 'a refresh adopts an already pending edition');
} finally {
  await act(async () => root.unmount());
  dom.window.close();
}
