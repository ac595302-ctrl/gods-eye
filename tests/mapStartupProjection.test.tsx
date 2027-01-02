import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { ARTICLE_PLACE_RESOLVER_VERSION, ARTICLE_PLACE_SCHEMA, type ArticlePlaceResult } from '../src/features/world-map/runtime/geographic-data/articlePlace';
import { extractNewsGeoPointBatch } from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';
import { ScreenShownContext } from '../src/platform/sessions/screenShown';
import { useLocatedStories } from '../src/features/world-map/ui/useLocatedStories';
import type { Article } from '../src/store/useNewsStore';
import type { WireEvent } from '../src/store/useFlashWireStore';

const place: ArticlePlaceResult = { schemaVersion: ARTICLE_PLACE_SCHEMA, resolverVersion: ARTICLE_PLACE_RESOLVER_VERSION,
  inputDigest: 'synthetic', basis: 'source_supported_place_mention', eventLocation: false, status: 'resolved',
  place: { label: 'Lisbon', lat: 38.72, lng: -9.14, region: 'europe', precision: 'city', confidence: .92,
    method: 'deterministic', evidence: ['Source names Lisbon'], spans: [] } };
const sample: Article = { id: 'one', link: 'https://startup.test/one', title: 'Reporting in Lisbon', source: 'Synthetic News',
  pubDate: '2026-01-02T12:00:00Z', contentSnippet: 'The city was named in the source.', image: 'https://startup.test/photo.jpg',
  canonicalArticleId: 'article:one', canonicalRevisionId: 'revision:one:2' };
let displayReads = 0;
const pending = { ...sample, canonicalRevisionId: undefined, get title() { displayReads++; return sample.title; },
  get contentSnippet() { displayReads++; return sample.contentSnippet; }, get source() { displayReads++; return sample.source; } };
assert.deepEqual(extractNewsGeoPointBatch({ articles: [pending], places: new Map() }), []);
assert.equal(displayReads, 0, 'an article without a place answer does not prepare display text');
const key = 'revision:revision:one:2';
const [drawn] = extractNewsGeoPointBatch({ articles: [sample], places: new Map([[key, place]]) });
assert.equal(drawn.title, sample.title); assert.equal(drawn.canonicalArticleId, sample.canonicalArticleId);
assert.equal(drawn.canonicalRevisionId, sample.canonicalRevisionId); assert.equal(drawn.image, sample.image);
assert.equal(drawn.locationName, 'Lisbon'); assert.equal(drawn.lat, 38.72); assert.equal(drawn.lng, -9.14);
assert.equal(drawn.geoPrecision, 'city'); assert.ok(drawn.geoEvidence?.includes('Source names Lisbon'));

const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost:3000/', pretendToBeVisual: true });
const globals = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'] as const;
const previous = new Map(globals.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
let nextIdle = 0;
const idle = new Map<number, (deadline: { didTimeout: boolean; timeRemaining(): number }) => void>();
Object.defineProperty(dom.window, 'requestIdleCallback', { configurable: true, value: (callback: (deadline: { didTimeout: boolean; timeRemaining(): number }) => void) => { const id = ++nextIdle; idle.set(id, callback); return id; } });
Object.defineProperty(dom.window, 'cancelIdleCallback', { configurable: true, value: (id: number) => idle.delete(id) });
const calls: Array<{ keys: string[]; signal: AbortSignal; answer(value: Response): void }> = [];
Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: (_url: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
  const signal = init.signal!;
  calls.push({ keys: JSON.parse(String(init.body)).items.map((item: { key: string }) => item.key), signal, answer: resolve });
  signal.addEventListener('abort', () => reject(signal.reason), { once: true });
}) });
const articles: Article[] = Array.from({ length: 80 }, (_, index) => ({ ...sample, id: `story-${index}`,
  link: `https://startup.test/story-${index}`, canonicalArticleId: undefined, canonicalRevisionId: undefined }));
const wire: WireEvent = { id: 'wire', title: 'Synthetic sensor report', summary: 'Reported at supplied coordinates.',
  source: 'Synthetic Wire', sourceType: 'news', url: 'https://startup.test/wire', timestamp: Date.parse('2026-01-02T13:00:00Z'), metadata: { lat: 35.2, lng: 139.1 } };
const texts = {}, kept: never[] = [], sports: Article[] = [], flash = [wire], statuses: Array<string | null> = [];
const status = (value: string | null) => { statuses.push(value); };
let current!: ReturnType<typeof useLocatedStories>, inputNews = articles, inputFlash = flash;
const frames: string[][] = [];
let visible = true;
function Fixture() {
  return <ScreenShownContext.Provider value={visible}><Projected /></ScreenShownContext.Provider>;
}
function Projected() {
  current = useLocatedStories({ news: inputNews, sports, flash: inputFlash, texts, performanceMode: true, kept, onStatus: status });
  frames.push(current.points.map(p => p.title));
  return <output>{current.points.length}</output>;
}
const root = createRoot(dom.window.document.getElementById('root')!);
const flushIdle = async (short = false) => {
  const entries = [...idle.entries()]; idle.clear();
  await act(async () => { for (const [, callback] of entries) callback({ didTimeout: !short, timeRemaining: () => short ? 0 : 8 }); await Promise.resolve(); });
};
try {
  await act(async () => { root.render(<Fixture/>); await Promise.resolve(); });
  assert.equal(calls.length, 2, 'the bounded initial and bulk place requests start');
  assert.equal(idle.size, 1);
  visible = false;
  await act(async () => { root.render(<Fixture/>); });
  assert.equal(idle.size, 0, 'leaving the map cancels queued projection work');
  visible = true;
  await act(async () => { root.render(<Fixture/>); });
  assert.equal(idle.size, 1, 'returning resumes projection');
  assert.equal(calls.length, 2, 'returning does not duplicate in-flight place requests');
  await flushIdle();
  assert.equal(idle.size, 0, 'unanswered articles do not consume repeated idle slices');
  assert.equal(current.points.length, 1);
  assert.equal(current.points[0].lat, 35.2); assert.equal(current.points[0].lng, 139.1);
  assert.equal(current.ready, true, 'an explicitly located wire remains usable while articles wait');

  await act(async () => {
    calls[0].answer(Response.json({ places: { [calls[0].keys[0]]: place } }));
    calls[1].answer(Response.json({ places: {} }));
    for (let turn = 0; turn < 8; turn++) await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  await flushIdle();
  const article = current.points.find(point => point.id === 'news-story-0');
  assert.ok(article, 'a later place answer becomes a map point');
  assert.equal(article.locationName, 'Lisbon'); assert.equal(article.lat, 38.72); assert.equal(article.lng, -9.14);
  assert.ok(current.points.some(point => point.id === 'flash-wire'), 'the wire coordinate remains present');
  assert.equal(current.waiting, 0);
  inputNews = [{ ...articles[0], title: 'Corrected reporting', canonicalArticleId: 'article-zero', canonicalRevisionId: 'revision-zero-2' }, ...articles.slice(1)];
  await act(async () => { root.render(<Fixture/>); });
  assert.equal(current.points.some(point => point.id === 'news-story-0'), false, 'a revised source leaves immediately, before idle projection');
  inputNews = articles.slice(1);
  await act(async () => { root.render(<Fixture/>); });
  assert.equal(current.points.some(point => point.id === 'news-story-0'), false, 'a removed source cannot return');
  assert.ok(current.points.some(point => point.id === 'flash-wire'), 'unaffected wire remains visible');

  // Fresh objects with identical bounded place evidence can use their server answer.
  inputFlash = [];
  const callsBeforeReplacement = calls.length;
  inputNews = [{ ...articles[0], image: 'https://startup.test/replacement.jpg' }];
  frames.length = 0;
  await act(async () => { root.render(<Fixture/>); });
  assert.ok(frames.length && frames.every(titles => titles.length === 1 && titles[0] === sample.title));
  assert.equal(current.points[0].image, inputNews[0].image, 'the point is derived from the new article');
  assert.equal(calls.length, callsBeforeReplacement, 'identical evidence needs no additional request');
  inputNews = [{ ...inputNews[0], contentSnippet: 'A different city appears in the correction.' }];
  await act(async () => { root.render(<Fixture/>); });
  assert.equal(current.points.length, 0, 'matching IDs do not preserve superseded evidence while its place is pending');

  inputFlash = flash;
  await act(async () => { root.render(<Fixture/>); });
  await flushIdle();
  assert.ok(current.points.some(point => point.id === 'flash-wire'));

  // A new, already-located batch replaces every input at once, as happens when
  // the authoritative publication page arrives after the dashboard cache.
  inputFlash = [];
  inputNews = articles.slice(0, 70).map((row, i) => ({ ...row, title: `Morning report ${i} in Lisbon`, articlePlace: place }));
  frames.length = 0;
  await act(async () => { root.render(<Fixture/>); });
  assert.ok(frames.length && frames.every(titles => titles.length === 60 && titles.every(title => title.startsWith('Morning report'))),
    'each handoff render shows only fresh stories, without an empty intermediate frame');
  assert.equal(current.points.length, 60, 'synchronous work is capped at one page');
  await flushIdle(true);
  for (let i = 0; i < 8 && idle.size; i++) await flushIdle();
  assert.ok(frames.every(titles => titles.length >= 60), 'a short idle slice cannot replace a full first page with a single story');
  assert.equal(current.points.length, 70, 'the background projection still covers the entire page');
  frames.length = 0;
  inputNews = inputNews.map((row, i) => ({ ...row, title: `Afternoon report ${i} in Lima`,
    canonicalRevisionId: `revision:pm:${i}`, articlePlace: { ...place, place: { ...place.place!, label: 'Lima', lat: -12.05, lng: -77.04 } } }));
  await act(async () => { root.render(<Fixture/>); });
  assert.ok(frames.length && frames.every(titles => titles.length === 60 && titles.every(title => title.startsWith('Afternoon report'))));
  assert.ok(current.points.every(point => point.locationName === 'Lima' && point.lat === -12.05));
  await flushIdle();
  assert.equal(current.points.length, 70);
  inputNews = []; inputFlash = [];
  await act(async () => { root.render(<Fixture/>); });
  assert.equal(current.points.length, 0, 'an empty source list retires all automatic markers immediately');
} finally {
  await act(async () => root.unmount());
  for (const [key, descriptor] of previous) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete (globalThis as any)[key];
  dom.window.close();
}
console.log('mapStartupProjection: unanswered articles yield promptly; explicit and resolved locations remain accurate');
