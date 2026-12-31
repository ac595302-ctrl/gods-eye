import assert from 'node:assert/strict';
import { mock } from 'node:test';
import type { Article } from '../src/store/useNewsStore';
import type { ReaderIntelTab } from '../src/store/useReaderIntelStore';
import { ARTICLE_TOPIC_VERSION } from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';

const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
const stringify = JSON.stringify;
const data = new Map<string, string>();
const writes = new Map<string, number>();
const win = new EventTarget();
const doc = new EventTarget();
const storage: Storage = {
  get length() { return data.size; }, key: index => [...data.keys()][index] ?? null,
  getItem: key => data.get(key) ?? null, removeItem: key => { data.delete(key); }, clear: () => data.clear(),
  setItem: (key, value) => { writes.set(key, (writes.get(key) || 0) + 1); data.set(key, value); },
};
Object.defineProperty(win, 'localStorage', { value: storage });
Object.defineProperty(globalThis, 'window', { value: win, configurable: true });
Object.defineProperty(globalThis, 'document', { value: doc, configurable: true });
mock.timers.enable({ apis: ['setTimeout'] });
let encodings = 0;
JSON.stringify = ((...args: unknown[]) => {
  const value = args[0] as { state?: Record<string, unknown> } | undefined;
  if (value?.state && ('globalNews' in value.state || 'tabs' in value.state)) encodings++;
  return Reflect.apply(stringify, JSON, args);
}) as typeof JSON.stringify;

try {
  const { useNewsStore } = await import('../src/store/useNewsStore');
  const { useReaderIntelStore } = await import('../src/store/useReaderIntelStore');
  const articles: Article[] = Array.from({ length: 60 }, (_, index) => ({
    id: `fixture-${index}`, title: `Fixture ${index}`, link: `https://example.com/${index}`,
    source: 'Synthetic', pubDate: '2026-01-01T00:00:00Z', contentSnippet: 'x'.repeat(600), image: '',
  }));
  for (let update = 0; update < 100; update++) {
    useNewsStore.getState().setGlobalNews(articles.map(article => ({ ...article, title: `${article.title} update ${update}` })), 'WORLD');
  }
  assert.equal(encodings, 0, '100 real news-store updates must not serialize 100 discarded snapshots');
  assert.equal(writes.size, 0);
  mock.timers.tick(499);
  assert.equal(writes.size, 0);
  mock.timers.tick(1);
  assert.equal(writes.get('news-feed-cache-v4'), 1);
  assert.equal(encodings, 1, 'one deferred encode: the news copy is bounded in it, not parsed and encoded again');
  const news = JSON.parse(data.get('news-feed-cache-v4')!);
  assert.equal(news.state.globalNews.WORLD.length, 35, 'existing persisted cap is unchanged');
  assert.match(news.state.globalNews.WORLD[0].title, /update 99$/);
  assert.equal(news.state.globalNews.WORLD[0].articleTopics.version, ARTICLE_TOPIC_VERSION);
  assert.equal(news.state.globalNews.WORLD[0].articleTopics.assignments.length, 0);
  assert.equal(news.state.globalNews.WORLD[0].articleTopics.displayCoverage, 0);
  assert.equal(news.state.globalNews.WORLD[0].articleTopics.status, 'unavailable');
  assert.equal(useNewsStore.getState().globalNews.WORLD.length, 60, 'live data was not shrunk to the durable cap');

  encodings = 0;
  for (let index = 0; index < 10; index++) {
    const tab: ReaderIntelTab = {
      id: `tab-${index}`, readerKey: 'fixture-reader', readerKind: 'article', readerData: { title: 'Fixture' },
      title: `Fixture ${index}`, query: 'Synthetic query', sourceTitle: 'Synthetic', status: 'running',
      statusDetail: 'Working', answer: 'x'.repeat(30_000), logs: [], sourceSnapshot: { title: 'Fixture', content: 'x'.repeat(10_000) },
      createdAt: index, updatedAt: index,
    };
    useReaderIntelStore.getState().upsertTab(tab);
  }
  for (let update = 0; update < 100; update++) useReaderIntelStore.getState().updateTab('tab-0', { statusDetail: `Progress ${update}` });
  assert.equal(encodings, 0, 'Reader Intel streaming updates defer encoding too');
  mock.timers.tick(399);
  assert.equal(writes.get('reader-intel-store'), undefined);
  mock.timers.tick(1);
  assert.equal(writes.get('reader-intel-store'), 1);
  assert.equal(encodings, 2);
  const reader = JSON.parse(data.get('reader-intel-store')!);
  assert.equal(reader.version, 2);
  assert.equal(reader.state.tabs.length, 10);
  assert.equal(reader.state.activeTabByReader['fixture-reader'], 'tab-9');
  assert.equal(reader.state.tabs.find((tab: ReaderIntelTab) => tab.id === 'tab-0').answer.length, 30_000);
  assert.ok(reader.state.tabs.every((tab: ReaderIntelTab) => tab.status === 'error'), 'existing interrupted-on-reload persistence policy is retained');
  assert.equal(useReaderIntelStore.getState().tabs.find(tab => tab.id === 'tab-0')!.statusDetail, 'Progress 99', 'persistence must not rewrite live status');

  useReaderIntelStore.getState().updateTab('tab-0', { status: 'completed', answer: 'Final evidence' });
  win.dispatchEvent(new Event('pagehide'));
  assert.equal(writes.get('reader-intel-store'), 2, 'lifecycle flush still saves pending completed work');
  await useReaderIntelStore.persist.rehydrate();
  assert.equal(useReaderIntelStore.getState().tabs.find(tab => tab.id === 'tab-0')!.answer, 'Final evidence');
  assert.equal(useReaderIntelStore.getState().tabs.find(tab => tab.id === 'tab-0')!.status, 'completed');
  const legacyNews = JSON.parse(data.get('news-feed-cache-v4')!);
  delete legacyNews.state.globalNews.WORLD[0].articleTopics;
  data.set('news-feed-cache-v4', JSON.stringify(legacyNews));
  await useNewsStore.persist.rehydrate();
  assert.equal(useNewsStore.getState().globalNews.WORLD.length, 35);
  assert.match(useNewsStore.getState().globalNews.WORLD[0].title, /update 99$/);
  assert.equal(useNewsStore.getState().globalNews.WORLD[0].articleTopics?.version, ARTICLE_TOPIC_VERSION, 'legacy cached articles gain canonical topics once during hydration');
  assert.equal(useNewsStore.getState().globalNews.WORLD[0].articleTopics?.assignments.length, 0);
  assert.equal(useNewsStore.getState().globalNews.WORLD[0].articleTopics?.displayCoverage, 0);
} finally {
  JSON.stringify = stringify;
  mock.timers.reset();
  if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow); else Reflect.deleteProperty(globalThis, 'window');
  if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument); else Reflect.deleteProperty(globalThis, 'document');
}
console.log('Real News/Reader stores defer burst encoding and preserve flush/hydration contracts.');
