import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import React, { act } from 'react';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { test } from 'node:test';

test('instruction editor saves bounded drafts, confirms restore, reports persistence state, and restores focus on Escape', async () => {
  const dom = new JSDOM('<!doctype html><body><button id="open-editor">Open editor</button><div id="root"></div></body>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const globalKeys = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
  const previous = new Map(globalKeys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries({
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });

  const entryPoint = new URL('../src/features/ask-ai/ui/research/InstructionEditor.tsx', import.meta.url).pathname;
  const compiled = await build({
    entryPoints: [entryPoint],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    jsx: 'automatic',
    external: ['react', 'react/*', 'lucide-react'],
    loader: { '.css': 'empty' },
  });
  const editorModule = { exports: {} as Record<string, unknown> };
  new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(
    createRequire(import.meta.url), editorModule, editorModule.exports,
  );
  const Editor = editorModule.exports.default as React.ComponentType<{
    value: string;
    enabled: boolean;
    onSave: (value: string, enabled: boolean) => void;
    onClose: () => void;
    busy?: boolean;
    error?: string;
  }>;
  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const opener = dom.window.document.getElementById('open-editor') as HTMLButtonElement;
  const root = createRoot(container);
  const saved: Array<{ value: string; enabled: boolean }> = [];
  let closed = 0;
  const props = {
    value: 'Keep findings concise',
    enabled: true,
    onSave: (value: string, enabled: boolean) => saved.push({ value, enabled }),
    onClose: () => { closed += 1; },
  };
  const button = (label: string) => {
    const found = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label);
    assert.ok(found, `Expected button: ${label}`);
    return found as HTMLButtonElement;
  };
  const setTextarea = (textarea: HTMLTextAreaElement, value: string) => act(() => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')?.set?.call(textarea, value);
    textarea.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    textarea.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  });

  try {
    opener.focus();
    await act(async () => { root.render(<Editor {...props} />); });
    const dialog = container.querySelector<HTMLElement>('[role="dialog"]');
    assert.ok(dialog);
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.ok(dialog.textContent?.includes('System prompt'));
    assert.match(dialog.textContent || '', /cannot override system rules, security safeguards, or required approvals/i);

    const textarea = container.querySelector<HTMLTextAreaElement>('#instruction-editor-text');
    assert.ok(textarea);
    assert.equal(textarea.maxLength, 6_000);
    assert.strictEqual(dom.window.document.activeElement, textarea, 'opening focuses the editor');
    assert.ok(container.textContent?.includes('21 / 6,000 characters'));

    setTextarea(textarea, 'Lead with verified facts.');
    assert.ok(container.textContent?.includes('25 / 6,000 characters'));
    const instructionSwitch = container.querySelector<HTMLInputElement>('#instruction-editor-enabled');
    assert.ok(instructionSwitch);
    await act(async () => { instructionSwitch.click(); });
    assert.equal(instructionSwitch.checked, false);
    await act(async () => { button('Save').click(); });
    assert.deepEqual(saved.at(-1), { value: 'Lead with verified facts.', enabled: false });

    await act(async () => { button('Restore defaults').click(); });
    assert.ok(container.querySelector('[aria-label="Confirm restore defaults"]'));
    await act(async () => { button('Clear and disable').click(); });
    assert.equal(textarea.value, '');
    assert.equal(instructionSwitch.checked, false);
    assert.ok(container.textContent?.includes('Defaults restored in this draft. Save to apply the change.'));
    await act(async () => { button('Save').click(); });
    assert.deepEqual(saved.at(-1), { value: '', enabled: false });

    await act(async () => { root.render(<Editor {...props} busy error="Secure storage is unavailable." />); });
    assert.equal(button('Saving…').disabled, true);
    assert.equal(container.querySelector<HTMLTextAreaElement>('#instruction-editor-text')?.disabled, true);
    assert.equal(container.querySelector('[role="alert"]')?.textContent, 'Secure storage is unavailable.');

    await act(async () => {
      dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    assert.equal(closed, 1, 'Escape dismisses the editor');
    await act(async () => { root.render(null); });
    assert.strictEqual(dom.window.document.activeElement, opener, 'closing returns focus to the opener');
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test('global checkbox styles exclude the instruction and session switches', async () => {
  const { readFileSync } = await import('node:fs');
  const rules = readFileSync('src/index.css', 'utf8').split('\n').filter(line => /^\s*input[^{]*type="checkbox"[^{]*\{/.test(line) && !line.includes('indeterminate {') && !line.includes(':indeterminate {'));
  assert.equal(rules.length, 4);
  for (const rule of rules) {
    const exclusions = [...rule.matchAll(/:not\(:where\(([^)]+)\)\)/g)]
      .flatMap(match => match[1].split(',').map(selector => selector.trim()));
    for (const selector of ['.instruction-editor-switch', '.session-feed-switch']) {
      assert.ok(exclusions.includes(selector), `${selector} must be excluded from ${rule}`);
    }
  }
});
