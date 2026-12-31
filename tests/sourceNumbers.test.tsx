import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { test } from 'node:test';
import type { ResearchCitation } from '../src/shared/externalResearch';
import { citedSources } from '../src/features/ask-ai/runtime/citedSources';
import { numberOfSource, sourceNumbers, sourceOfLink } from '../src/features/ask-ai/ui/research/sourceNumbers';

// Owner, 6 Dec 2026: the source cards read L1, W4, C3 and matched nothing in the answer. Every cited source now has one
// number, 1..N in the order the answer first names it, and the answer's markers and links show the same number.
const receipts: ResearchCitation[] = [
  { id: 'C1', provider: 'news', remoteId: 'a', title: 'First receipt', url: 'https://news.example/one' },
  { id: 'C2', provider: 'news', remoteId: 'b', title: 'Second receipt', url: 'https://news.example/two' },
  { id: 'W:run-7:4', provider: 'news', remoteId: 'c', title: 'Web page', url: 'https://web.example/page' },
  { id: 'C3', provider: 'news', remoteId: 'd', title: 'Not cited', url: 'https://news.example/three' },
];
const answer = 'Opening claim [C2]. A linked page [Web page](https://web.example/page) and an unlisted one [Outside](https://other.example/x). Later [C1].';

test('cited sources are numbered in the order the answer names them', () => {
  const cited = citedSources(answer, receipts);
  assert.deepEqual(cited.map((item) => item.title), ['Second receipt', 'Web page', 'Outside', 'First receipt']);
  const numbers = sourceNumbers(cited);
  assert.equal(numberOfSource(numbers, receipts[1]), 1);
  assert.equal(sourceOfLink(numbers, 'https://web.example/page')?.number, 2);
  assert.equal(sourceOfLink(numbers, 'https://other.example/x')?.number, 3);
  assert.equal(numberOfSource(numbers, receipts[0]), 4);
  assert.equal(numberOfSource(numbers, receipts[3]), undefined, 'a source the answer does not cite has no number');
});

test('an Expected and found block counts as citing its sources', () => {
  const text = 'Summary [C1].\n\n```godseye-expectations\n{"expectations":[{"kind":"claim","text":"x","result":"found","citationIds":["C3"]}]}\n```';
  assert.deepEqual(citedSources(text, receipts).map((item) => item.id), ['C1', 'C3']);
  // An interactive view's sources count too, by id or by address.
  const view = 'Summary.\n\n```godseye-ui\n{"kind":"timeline","items":[{"label":"x","citationIds":["C2"]},{"label":"y","citationUrls":["https://web.example/page"]}]}\n```';
  assert.deepEqual(citedSources(view, receipts).map((item) => item.id), ['C2', 'W:run-7:4']);
});

test('the answer shows the same numbers as the Sources list', async () => {
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost/', pretendToBeVisual: true });
  const keys = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const previous = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  try {
    const [{ createRoot }, { default: ResearchAnswer }, { SourceNumberContext }] = await Promise.all([
      import('react-dom/client'), import('../src/features/ask-ai/ui/research/ResearchAnswer'), import('../src/features/ask-ai/ui/research/sourceNumbers'),
    ]);
    const container = dom.window.document.getElementById('root')!, root = createRoot(container), opened: string[] = [];
    const numbers = sourceNumbers(citedSources(answer, receipts));
    await act(async () => { root.render(<SourceNumberContext.Provider value={numbers}><ResearchAnswer text={answer} citations={receipts} onOpenCitation={(citation) => opened.push(citation.title)} /></SourceNumberContext.Provider>); });
    const chips = [...container.querySelectorAll<HTMLButtonElement>('.research-inline-citation')];
    assert.deepEqual(chips.map((chip) => chip.textContent), ['1', '2', '3', '4']);
    assert.deepEqual(chips.map((chip) => chip.getAttribute('aria-label')), ['Open source 1: Second receipt', 'Open source 2: Web page', 'Open source 3: Outside', 'Open source 4: First receipt']);
    await act(async () => { chips[1].click(); });
    assert.deepEqual(opened, ['Web page']);
    // Without a Sources list (a live, unfinished answer) a marker keeps its own digits.
    await act(async () => { root.render(<ResearchAnswer text="Live [C2]." citations={receipts} onOpenCitation={() => undefined} />); });
    assert.deepEqual([...container.querySelectorAll('.research-inline-citation')].map((chip) => chip.textContent), ['2']);
    await act(async () => root.unmount());
  } finally {
    for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete (globalThis as Record<string, unknown>)[key]; }
  }
});
