import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { test } from 'node:test';

class FakePort {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  readonly sent: unknown[] = [];
  closed = false;
  postMessage(value: unknown) { this.sent.push(value); }
  close() { this.closed = true; }
  emit(data: unknown) { this.onmessage?.({ data } as MessageEvent); }
  start() {}
}

class FakeMessageChannel {
  static readonly instances: FakeMessageChannel[] = [];
  readonly port1 = new FakePort();
  readonly port2 = new FakePort();
  constructor() { FakeMessageChannel.instances.push(this); }
}

test('HTML and SVG previews require a click, run in a restricted sandbox, and can be reset', { timeout: 10000 }, async () => {
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost/', pretendToBeVisual: true });
  const globalKeys = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const previous = new Map(globalKeys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.defineProperty(dom.window, 'MessageChannel', { configurable: true, value: FakeMessageChannel });
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }

  const [{ createRoot }, { default: ResearchAnswer }, { MAX_ARTIFACT_BYTES }] = await Promise.all([
    import('react-dom/client'), import('../src/features/ask-ai/ui/research/ResearchAnswer'), import('../src/features/ask-ai/ui/research/ArtifactPreview'),
  ]);
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  const renderAnswer = async (text: string) => act(async () => {
    root.render(<ResearchAnswer text={text} citations={[]} onOpenCitation={() => undefined} />);
  });
  const button = (label: string) => {
    const found = [...container.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim() === label);
    assert.ok(found, `Expected button: ${label}`);
    return found;
  };
  const click = async (element: HTMLButtonElement) => act(async () => { element.click(); });

  try {
    await renderAnswer('A concise answer.\n\n```godseye-scene\nreturn {html:"<p>Evidence</p>",state:{}};\n```');
    assert.equal(container.querySelector('details.research-scene-code')?.hasAttribute('open'),false,'scene implementation is collapsed in docked prose by default');
    assert.match(container.querySelector('summary')?.textContent||'',/expanded workspace/);
    assert.equal(container.querySelector('iframe'),null,'collapsing source never executes code');
    const htmlSource = '<h1>first version</h1><script>window.previewRan = true;</script><img src="https://outside.example.test/image.png"><form action="https://outside.example.test/submit"></form><a href="https://outside.example.test/" target="_top" download>leave</a>';
    await renderAnswer(`\`\`\`html\n${htmlSource}\n\`\`\`\n\n\`\`\`javascript\nalert('not previewable')\n\`\`\``);
    assert.equal(container.querySelector('iframe'), null, 'mounting an answer does not execute its artifact');
    assert.equal([...container.querySelectorAll('.research-artifact-actions button')].filter(button => /^(Preview|Run JavaScript)$/.test(button.textContent || '')).length, 2, 'HTML preview and explicit JavaScript run are separate controls');
    assert.equal(container.querySelectorAll('[aria-label="Copy code"]').length, 2, 'each code block has an explicit copy action');
    assert.equal(container.querySelector('.research-artifact pre code')?.textContent, htmlSource);
    assert.ok(container.textContent?.includes("alert('not previewable')"));

    await click(button('Run JavaScript'));
    let executor = container.querySelector<HTMLIFrameElement>('.research-artifact-executor');
    assert.ok(executor, 'explicit Run creates the fixed executor frame');
    assert.equal(executor.getAttribute('src'), '/research-runtime/artifact-frame.html');
    assert.equal(executor.getAttribute('sandbox'), 'allow-scripts', 'the execution frame has scripts but not same-origin');
    assert.equal(executor.hasAttribute('hidden'), true, 'the execution boundary is not shown as a blank preview');
    assert.equal(executor.getAttribute('srcdoc'), null, 'neither wrapper nor source is interpolated into srcdoc');
    assert.equal(FakeMessageChannel.instances.length, 0, 'execution waits for the fixed wrapper to load');
    let connection: { type: string; token: number } | null = null;
    Object.defineProperty(executor.contentWindow!, 'postMessage', {
      configurable: true,
      value: (message: { type: string; token: number }) => { connection = message; },
    });
    await act(async () => executor!.dispatchEvent(new dom.window.Event('load')));
    const runChannel = FakeMessageChannel.instances.at(-1)!;
    assert.deepEqual(connection, { type: 'connect', token: (connection as { token: number }).token });
    assert.equal(typeof (connection as { token: number }).token, 'number', 'the wrapper handshake token matches the UI protocol');
    const runToken = (connection as { token: number }).token;
    await act(async () => runChannel.port1.emit({ type: 'ready', token: runToken }));
    assert.deepEqual(runChannel.port1.sent, [{ type: 'run', token: runToken, code: "alert('not previewable')" }]);
    const outputMarkup = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><circle cx="5" cy="5" r="4"/></svg>';
    await act(async () => runChannel.port1.emit({ type: 'result', token: runToken, output: { kind: 'svg', content: outputMarkup } }));
    assert.equal(container.querySelector('.research-artifact-executor'), null, 'the executor frame is discarded on result');
    let generated = container.querySelector<HTMLIFrameElement>('.research-artifact-output iframe');
    assert.ok(generated, 'valid output is shown only after the result message');
    assert.equal(generated.getAttribute('sandbox'), '', 'generated SVG is rendered in a separate inert sandbox');
    assert.doesNotMatch(generated.getAttribute('srcdoc') || '', /<script|alert\(1\)/, 'generated markup is sanitized before preview');
    assert.ok(container.querySelector('button')?.textContent !== 'Run JavaScript' || container.textContent?.includes('Download artifact'));
    await click(button('Reset run'));
    assert.equal(container.querySelector('.research-artifact-output iframe'), null, 'reset clears generated output');

    await click(button('Preview'));
    let iframe = container.querySelector<HTMLIFrameElement>('iframe');
    assert.ok(iframe, 'the user action creates the preview frame');
    assert.equal(iframe.getAttribute('sandbox'), '', 'static preview has no sandbox capabilities');
    assert.equal(iframe.getAttribute('src'), null, 'the artifact has no navigable iframe URL');
    assert.equal(iframe.getAttribute('allow'), null);
    assert.match(iframe.title, /HTML artifact preview/);
    const srcdoc = iframe.getAttribute('srcdoc') || '';
    const policy = srcdoc.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)?.[1];
    assert.ok(policy, 'the preview document starts with a CSP meta policy');
    for (const directive of [
      "default-src 'none'", "connect-src 'none'", "frame-src 'none'", "object-src 'none'",
      "base-uri 'none'", "form-action 'none'", "navigate-to 'none'", "script-src 'none'", "img-src 'none'",
    ]) assert.ok(policy.includes(directive), `preview CSP includes ${directive}`);
    assert.doesNotMatch(policy, /https?:|script-src[^;]*unsafe-inline|unsafe-eval/i, 'the policy grants no network source or executable script');
    assert.doesNotMatch(iframe.getAttribute('sandbox') || '', /allow-same-origin|allow-scripts|allow-downloads|allow-top-navigation|allow-forms|allow-popups/);
    assert.doesNotMatch(srcdoc, /<script|previewRan|outside\.example\.test|<img|<form|<a\b/i, 'sanitization strips scripts and resource/navigation-bearing markup');
    assert.match(srcdoc, /first version/, 'safe visual content remains available');

    await click(container.querySelector<HTMLButtonElement>('[aria-label="Close and reset preview"]')!);
    assert.equal(container.querySelector('iframe'), null, 'closing unloads and clears the sandbox frame');
    await click(button('Preview'));
    const reopened = container.querySelector('iframe');
    assert.ok(reopened && reopened !== iframe, 'a later explicit preview creates a fresh frame');

    const updatedSource = '<h1>updated version</h1><script>window.previewRan = 2;</script>';
    await renderAnswer(`\`\`\`html\n${updatedSource}\n\`\`\``);
    assert.equal(container.querySelector('iframe'), null, 'changed source stops the old preview without executing updated code');
    await click(button('Preview updated code'));
    iframe = container.querySelector<HTMLIFrameElement>('iframe');
    assert.ok(iframe?.getAttribute('srcdoc')?.includes('updated version'), 'updated static markup appears only after its explicit preview action');
    assert.doesNotMatch(iframe?.getAttribute('srcdoc') || '', /<script|previewRan/);
    await click(container.querySelector<HTMLButtonElement>('[aria-label="Close and reset preview"]')!);

    await renderAnswer('```SVG\n<svg xmlns="http://www.w3.org/2000/svg"><defs><marker id="arrow" markerWidth="7" markerHeight="7" refX="9" refY="5" orient="auto"><path d="M0 0L10 5L0 10Z" /></marker></defs><path d="M0 0L50 50" marker-end="url(#arrow)"/><text>safe preview</text></svg>\n```');
    assert.equal(container.querySelector('iframe'), null);
    await click(button('Preview'));
    iframe = container.querySelector<HTMLIFrameElement>('iframe');
    assert.match(iframe?.title || '', /SVG artifact preview/);
    assert.ok(iframe?.getAttribute('srcdoc')?.includes('<svg'));
    assert.match(iframe?.getAttribute('srcdoc') || '', /<marker/);
    assert.match(iframe?.getAttribute('srcdoc') || '', /marker-end="url\(#arrow\)"/, 'diagram arrows survive safe SVG sanitization');
    await click(container.querySelector<HTMLButtonElement>('[aria-label="Close and reset preview"]')!);

    await renderAnswer(`\`\`\`html\n${'x'.repeat(MAX_ARTIFACT_BYTES + 1)}\n\`\`\``);
    assert.equal(container.querySelector('iframe'), null);
    assert.equal([...container.querySelectorAll('.research-artifact-actions button')].find(button => button.textContent?.startsWith('Preview')), undefined, 'oversized artifacts cannot be previewed; copying inert source stays available');
    assert.match(container.textContent || '', /exceeds the 64 KB limit/);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
