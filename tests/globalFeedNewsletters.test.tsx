import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { NewsletterClient, NewsletterSettings } from '../src/features/global-feed/ui/GlobalFeedNewsletters';

const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost:3000/', pretendToBeVisual: true });
const keys = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
const previous = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

const [{ createRoot }, { default: GlobalFeedNewsletters }] = await Promise.all([
  import('react-dom/client'),
  import('../src/features/global-feed/ui/GlobalFeedNewsletters'),
]);
const container = dom.window.document.getElementById('root');
assert.ok(container);
const root = createRoot(container);
let settings: NewsletterSettings = { enabled: false, accountEmail: 'reader@example.com', senders: [], labelIds: [] };
const calls: string[] = [];
const client: NewsletterClient = {
  async gmailNewsletterSettings() { calls.push('settings'); return settings; },
  async setGmailNewsletterSettings(next) { calls.push(`save:${next.enabled}`); settings = { ...next, accountEmail: settings.accountEmail }; return settings; },
  async gmailNewsletters() { calls.push('read'); return { items: [{ id: 'mail-1', threadId: 'thread-1', from: 'weekly@example.com', subject: 'Weekly update', receivedAt: '2026-09-25T00:00:00Z', bodyText: 'private body must never render' }] }; },
  async gmailLabels() { calls.push('labels'); return [{ id: 'Label_newsletter', name: 'Newsletters', type: 'user' }, { id: 'INBOX', name: 'Inbox', type: 'system' }]; },
};
const settle = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const button = (name: string) => {
  const found = [...container.querySelectorAll('button')].find((node) => node.textContent?.includes(name));
  assert.ok(found, `Missing button ${name}`);
  return found;
};

try {
  await act(async () => { root.render(<GlobalFeedNewsletters client={client} onOpenExternalApps={() => calls.push('open')} />); await settle(); });
  assert.deepEqual(calls, ['settings'], 'opening the view reads only local opt-in state');
  assert.match(container.textContent || '', /Off by default/);
  assert.doesNotMatch(container.textContent || '', /Load newsletters/);

  await act(async () => { button('Choose newsletters').click(); await settle(); });
  assert.deepEqual(calls, ['settings', 'labels'], 'labels are fetched only after user opens scope settings');
  assert.doesNotMatch(container.textContent || '', /Inbox/, 'system inbox label is not selectable');
  const sender = container.querySelector('textarea');
  assert.ok(sender);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')?.set;
    assert.ok(setter);
    setter.call(sender, 'weekly@example.com');
    sender.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  await act(async () => { button('Enable newsletter summaries').click(); await settle(); });
  assert.equal(settings.enabled, true);
  assert.equal(calls.filter((call) => call === 'read').length, 1, 'approved metadata loads after explicit opt-in');

  await act(async () => { button('Load newsletters').click(); await settle(); });
  assert.equal(calls.filter((call) => call === 'read').length, 2);
  assert.match(container.textContent || '', /Weekly update/);
  assert.doesNotMatch(container.textContent || '', /private body must never render/);

  await act(async () => { dom.window.dispatchEvent(new dom.window.Event('blur')); });
  assert.equal(container.querySelectorAll('article').length, 0, 'leaving the window clears ephemeral newsletter metadata');
  await act(async () => { button('Load newsletters').click(); await settle(); });

  await act(async () => { button('Opt out').click(); await settle(); });
  assert.equal(settings.enabled, false);
  assert.equal(container.querySelectorAll('article').length, 0, 'opt-out clears ephemeral summaries');
  console.log('Newsletter opt-in remains explicit, bounded and metadata-only.');
} finally {
  await act(async () => { root.unmount(); });
  for (const key of keys) {
    const descriptor = previous.get(key);
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  dom.window.close();
}
