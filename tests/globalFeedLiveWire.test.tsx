import {registerHooks} from 'node:module';
registerHooks({load(url,context,next){return url.endsWith('.css')?{format:'module',source:'',shortCircuit:true}:next(url,context);}});
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

// Live Wire polish (24 Nov 2026). SYNTHETIC reports: three on one story from different sources, one alone.
const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost:3000/', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, ResizeObserver: class { observe() {} disconnect() {} }, IS_REACT_ACT_ENVIRONMENT: true, navigator: dom.window.navigator })) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
const [{ createRoot }, { default: GlobalFeedLiveWire }] = await Promise.all([import('react-dom/client'), import('../src/features/global-feed/ui/GlobalFeedLiveWire')]);
const now = Date.now();
const article = (id: string, source: string, title: string, minutes: number, biasRating: string) => ({ id, title, link: `https://example.com/${id}`, url: `https://example.com/${id}`, source, pubDate: new Date(now - minutes * 60_000).toISOString(), contentSnippet: `${title}. A synthetic summary.`, biasRating, factualityRating: 'high', category: 'WORLD' });
const articles = [
  article('a1', 'Wire One', 'Central bank raises interest rates by half a point to fight inflation', 5, 'center'),
  article('a2', 'Wire Two', 'Central bank raises interest rates by half a point to fight inflation', 9, 'left'),
  article('a3', 'Wire Three', 'Central bank raises interest rates half a point, fighting inflation', 12, 'right'),
  article('b1', 'Wire Four', 'Volcano erupts on remote island, flights diverted', 7, 'center'),
] as any[];
const container = dom.window.document.getElementById('root')!;
const root = createRoot(container);
const opened: string[] = [];
let order: string[] = [];
try {
  await act(async () => { root.render(<GlobalFeedLiveWire articles={articles} onOpen={(item, rows) => { opened.push(item.id!); order = rows.map(row => row.id!); }} onCoverage={() => undefined} onSave={() => {}} onAsk={() => {}} />); });
  assert.equal(container.querySelector('[aria-label="Live Wire view"] button[aria-pressed="true"]')?.textContent, 'Every report');
  assert.deepEqual([...container.querySelectorAll('.lw-row time')].map(node=>node.getAttribute('datetime')), [articles[0],articles[3],articles[1],articles[2]].map(article=>article.pubDate), 'default wire is globally newest-first');
  await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="Live Wire view"] button')!.click(); });
  const text = container.textContent || '';
  assert.doesNotMatch(text, /Story 0\d|Story Cluster|Cached Global Feed|Lead:/, 'no numbering, cluster jargon or implementation labels');
  assert.match(text, /4 reports in \d stories/);
  const stories = [...container.querySelectorAll('article.lw-story')];
  const multi = stories.find((story) => story.getAttribute('data-single') !== 'true');
  assert.ok(multi, 'the three reports on one story are grouped');
  {
    assert.match(multi.textContent || '', /3 reports from 3 publishers: 1 left, 1 center, 1 right/);
    const headline = multi.querySelector('h4')!.textContent!;
    const repeats = [...multi.querySelectorAll('.lw-row strong')].filter((node) => node.textContent === headline);
    assert.equal(repeats.length, 0, 'the story headline is not repeated in its own rows');
    assert.equal(multi.querySelectorAll('.lw-row').length, 3, 'and each report has its own row');
  }
  const switchGroup = container.querySelector('[aria-label="Live Wire view"]')!;
  assert.equal(switchGroup.querySelectorAll('button[aria-pressed="true"]').length, 1);
  // In a narrow place the report opens under its row; the newest one stands first.
  assert.equal(container.querySelectorAll('.lw-actions').length, 0);
  await act(async () => { (multi.querySelector('.lw-row') as HTMLButtonElement).click(); });
  assert.match(container.querySelector('.lw-report')!.textContent || '', /One of 3 reports on this story, from 3 publishers\./);
  const read = [...container.querySelectorAll('.lw-actions button')].find((button) => button.textContent === 'Read') as HTMLButtonElement;
  await act(async () => { read.click(); });
  assert.equal(opened[0], 'a1', 'the newest report is selected first and opens in the Reader');
  assert.deepEqual(order, ['a1','a2','a3','b1'], 'Reader follows grouped reports');
  await act(async () => { (switchGroup.querySelectorAll('button')[1] as HTMLButtonElement).click(); });
  assert.equal(container.querySelectorAll('.lw-row strong').length, 4, 'every report lists its own headline');
  await act(async () => { container.querySelector<HTMLButtonElement>('.lw-actions button')!.click(); });
  assert.deepEqual(order, ['a1','b1','a2','a3'], 'Reader follows chronological reports');
  const same = [article('c1', 'Wire One', articles[0].title, 5, 'center'), article('c2', 'Wire One', articles[0].title, 9, 'center')] as any[];
  await act(async () => { root.render(<GlobalFeedLiveWire key="one-source" articles={same} onOpen={() => undefined} onCoverage={() => undefined} onSave={() => {}} />); });
  await act(async () => { (container.querySelector('.lw-row') as HTMLButtonElement).click(); });
  assert.match(container.textContent || '', /One of 2 reports on this story, from 1 publisher\./);
  const long = Array.from({length:601},(_,i) => article('report'+i, 'Example', 'Report '+i, i, 'center')) as any[];
  let restored = false;
  const show = (count: number) => act(async () => {
    root.render(<GlobalFeedLiveWire key="long" articles={long.slice(0,count)}
      onOpen={(item, rows) => { opened.push(item.id!); order = rows.map(row => row.id!); }}
      onCoverage={() => undefined} onSave={() => {}} onShowRead={() => { restored = true; }} />);
  });
  const rows = () => container.querySelectorAll<HTMLButtonElement>('.lw-row');
  const range = () => container.querySelector('.feed-day-lead')!.textContent || '';
  const move = (direction: 'Newer' | 'Older') => act(async () => {
    container.querySelector<HTMLButtonElement>('[aria-label="'+direction+' reports"]')!.click();
  });
  for(const count of [299,300,301]){
    await show(count);
    assert.equal(rows().length,Math.min(count,300));
    assert.equal(!!container.querySelector('[aria-label="Older reports"]'),count>300);
  }
  await move('Older');
  assert.equal(rows().length,1);
  assert.match(range(),/301–301 of 301/);
  await move('Newer');
  assert.equal(rows().length,300);
  await show(601);
  await move('Older');
  await move('Older');
  assert.match(range(),/601–601 of 601/);
  await act(async () => { rows()[0].click(); });
  assert.ok(container.querySelector('.lw-report'));
  await show(301);
  assert.match(range(),/301–301 of 301/);
  await show(601);
  assert.match(range(),/301–600 of 601/,'late growth keeps the visible page after shrink');
  assert.equal(rows().length,300);
  assert.equal(container.querySelector('.lw-report'),null);
  await act(async () => { rows()[20].click(); });
  await act(async () => { container.querySelector<HTMLButtonElement>('.lw-actions button')!.click(); });
  assert.equal(opened.at(-1),'report320');
  assert.deepEqual(order,long.slice(300,600).map(item => item.id),'Reader follows only the visible reports');
  await show(0);
  await act(async () => { container.querySelector<HTMLButtonElement>('.feed-empty button')!.click(); });
  assert.ok(restored);
  await show(601);
  assert.match(range(),/1–300 of 601/,'restoring hidden read reports starts from the empty view’s first page');
  await move('Older');
  assert.equal(container.querySelector('.lw-report'),null,'a hidden selection is not reopened after restoring');
  console.log(`Live Wire: plain labels, one headline per story (a three-report story with its spread), every report listed, Read opens the selection.`);
} finally { await act(async () => { root.unmount(); }); }
