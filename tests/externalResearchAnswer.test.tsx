import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { test } from 'node:test';
import type { ResearchCitation } from '../src/shared/externalResearch';

test('research answers keep markup inert and preserve known-citation behavior', async () => {
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost/', pretendToBeVisual: true });
  const globalKeys = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const previous = new Map(globalKeys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }

  const [{ createRoot }, { default: ResearchAnswer }] = await Promise.all([
    import('react-dom/client'), import('../src/features/ask-ai/ui/research/ResearchAnswer'),
  ]);
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  const citation: ResearchCitation = { id: 'C1', provider: 'x', remoteId: 'post-1', title: 'Verified source' };
  const opened: string[] = [];
  const text = [
    'Literal <img src=x onerror=alert(1)> and <script>alert(1)</script>.',
    '',
    'Known [C1], unknown [C99].',
    '',
    '[Specification](https://example.com/spec) ![Source photograph](https://example.com/photo.jpg)',
    '[Unsafe](javascript:alert) [Private](http://127.0.0.1/a)',
    '',
    '| Source | Finding |',
    '| --- | --- |',
    '| Publisher | Evidence [C1] |',
    '',
    '```html',
    '<img src="https://tracker.example.test/pixel" onerror="alert(1)">',
    '```',
  ].join('\n');

  try {
    await act(async () => { root.render(<ResearchAnswer text={text} citations={[citation]} onOpenCitation={(item) => opened.push(item.remoteId)} />); });
    assert.equal(container.querySelectorAll('img').length, 1, 'only explicit public Markdown images render, not raw HTML or fenced image markup');
    const image = container.querySelector('img')!;
    assert.equal(image.alt, 'Source photograph');
    assert.equal(image.getAttribute('loading'), 'lazy');
    assert.equal(image.getAttribute('decoding'), 'async');
    assert.ok(image.src.includes('/api/connectors/research/image?url='), 'publisher media uses the bounded app loader, not the browser cookie jar');
    assert.equal(container.querySelector('script'), null, 'ordinary answer text never creates executable elements');
    assert.equal(container.querySelector('iframe'), null, 'HTML remains display-only until an explicit Preview action');
    assert.ok(container.textContent?.includes('<img src=x onerror=alert(1)>'));
    assert.ok(container.textContent?.includes('https://tracker.example.test/pixel'));
    assert.equal(container.querySelectorAll('.research-inline-citation').length, 2, 'only a known citation id becomes a button, including in table cells');
    assert.equal(container.querySelectorAll('a').length, 2, 'only explicit safe public Markdown links become navigable');
    assert.equal(container.querySelector('a')?.getAttribute('rel'), 'noopener noreferrer nofollow');
    assert.equal(container.querySelectorAll('table').length, 1, 'compact comparisons render as accessible tables');
    assert.ok(container.textContent?.includes('[C99]'), 'unknown citation references remain plain text');
    await act(async () => { image.dispatchEvent(new dom.window.Event('error')); });
    assert.equal(container.querySelector('img'), null, 'failed images show a useful fallback without broken-image icons');
    assert.ok(container.textContent?.includes('Image unavailable from this source.'));
    assert.ok(container.textContent?.includes('Retry image'));

    await act(async () => { container.querySelector<HTMLButtonElement>('.research-inline-citation')!.click(); });
    assert.deepEqual(opened, ['post-1']);

    const protectedText = [
      '![Inside](https://images.example.test/handoff.jpg)',
      '[Uncited story](https://news.example.test/review)',
      '```godseye-graph-ref-v1', 'reviewed-figure', '```',
      '```godseye-market', 'SPY', '```',
      '```godseye-dataset', '{}', '```',
      '```html', '<img src="https://images.example.test/artifact.jpg">', '```',
    ].join('\n');
    const shown = (renderDocumentGraph?: (elementId: string) => React.ReactNode) =>
      <ResearchAnswer displayOnly text={protectedText} citations={[]} onOpenCitation={() => assert.fail('No cited source')}
        renderDocumentGraph={renderDocumentGraph} />;
    await act(async () => { root.render(shown()); });
    assert.equal(container.querySelector('img, iframe, a, video, audio'), null);
    assert.match(container.textContent!, /Protected graph reference unavailable/);
    assert.equal(container.textContent?.match(/Live data is available/g)?.length, 2);
    await act(async () => { root.render(shown(id => <span data-figure={id}>Checked graph</span>)); });
    assert.equal(container.querySelector('[data-figure]')?.getAttribute('data-figure'), 'reviewed-figure');
    assert.equal(container.querySelector('img, iframe, a, video, audio'), null);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
