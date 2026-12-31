import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', {
  url: 'http://localhost:3000/',
  pretendToBeVisual: true,
});
const keys = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'] as const;
const previous = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries({
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
})) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
Object.defineProperty(dom.window.HTMLElement.prototype, 'getClientRects', {
  configurable: true,
  value: function(this: HTMLElement) {
    const body = this.closest<HTMLElement>('.external-provider-body');
    const detailOpen = body?.getAttribute('data-detail-open') === 'true';
    const focusVisible = this.classList.contains('external-back') || this.classList.contains('external-gmail-reader-heading')
      ? detailOpen
      : this.closest('.external-provider-nav, .external-provider-list') && detailOpen
        ? false
        : true;
    return { length: focusVisible ? 1 : 0 } as unknown as DOMRectList;
  },
});

const [{ createRoot }, { default: GmailWorkspace }, { createExternalAppsClient }] = await Promise.all([
  import('react-dom/client'),
  import('../src/features/external-apps/ui/GmailWorkspace'),
  import('../src/features/external-apps/ui/client'),
]);

const calls: Array<{ url: string; init?: RequestInit }> = [];
const operations: string[] = [];
const discussedMessages: string[] = [];
const researchFiles: Array<{ id: string; partId: string; name: string }> = [];
let readsEnabled = false;
let writesEnabled = false;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const fixtureFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  calls.push({ url, init });
  if (url === '/api/integrations/gmail/status') {
    return jsonResponse({ connected: true, accountEmail: 'operator@example.test', connectionGeneration: 'fixture-generation',
      writeOwner: 'f'.repeat(64), mailboxKey: readsEnabled ? 'a'.repeat(64) : undefined,
      evidenceSaveEnabled: false, scopes: [], missingScopes: [], readEnabled: true, sendEnabled: true, composeEnabled: true });
  }
  if (url === '/api/config/evidence-vault/prepare') return jsonResponse({ prepared: true, restartRequired: true });
  if (url === '/api/connectors/settings/gmail/read') {
    if (init?.method === 'PATCH') readsEnabled = Boolean(JSON.parse(String(init.body)).enabled);
    return jsonResponse({ readEnabled: readsEnabled, labelsEnabled: readsEnabled, mailboxKey: readsEnabled ? 'a'.repeat(64) : undefined });
  }
  if (url === '/api/connectors/settings/gmail') {
    if (init?.method === 'PATCH') writesEnabled = Boolean(JSON.parse(String(init.body)).enabled);
    return jsonResponse({ sendEnabled: writesEnabled, draftEnabled: writesEnabled });
  }
  if (url === '/api/deliveries/gmail/send') return jsonResponse({ status: 'awaiting_approval', approvalId: 'fixture-approval' }, 202);
  if (url === '/api/connectors/gmail/messages/mail-1/parts/part-1') return new Response('Attachment notes', { status: 200, headers: { 'Content-Type': 'text/plain' } });
  if (url === '/api/connectors/invoke') {
    const request = JSON.parse(String(init?.body)) as { operationId: string };
    operations.push(request.operationId);
    const results: Record<string, unknown> = {
      'gmail.labels.list': { labels: [{ id: 'INBOX', name: 'Inbox', type: 'system' }] },
      'gmail.search': { messages: [{ id: 'mail-1', threadId: 'thread-1', labelIds: ['INBOX'],
        from: 'Alex Chen <alex.chen@example.test>', subject: 'Fixture subject', receivedAt: '2026-09-24T12:00:00.000Z',
        snippet: 'Fixture preview text' }] },
      'gmail.message.get': { message: { mailboxKey: 'a'.repeat(64), readRevision: 'c'.repeat(64), id: 'mail-1', threadId: 'thread-1', labelIds: ['INBOX'],
        from: 'Alex Chen <alex.chen@example.test>', subject: 'Fixture subject', receivedAt: '2026-09-24T12:00:00.000Z',
        snippet: 'Fixture preview text', bodyText: 'Fixture message body remains selected.',
        bodyHtml: '<p style="text-align:center;color:#eeeeee;background-image:url(https://tracker.example.test/css)">Fixture message body remains selected. <a href="https://example.test/brief">Read brief</a> <a href="//example.test/more">More detail</a> <a href="javascript:alert(1)">Unsafe link</a></p><img src="https://tracker.example.test/open" alt="remote picture"><script>window.fixtureExecuted=true</script>',
        attachments: [{ filename: 'notes.txt', mimeType: 'text/plain', size: 16, partId: 'part-1' }] } },
    };
    const result = results[request.operationId];
    if (result === undefined) return jsonResponse({ code: 'invalid_input', error: 'Unknown fixture operation.' }, 400);
    return jsonResponse({ status: 'completed', operationId: request.operationId, result });
  }
  throw new Error(`Unexpected fixture request: ${url}`);
};
Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: fixtureFetch });

function button(container: HTMLElement, text: string) {
  const found = [...container.querySelectorAll('button')].find((element) => element.textContent?.includes(text));
  assert.ok(found, `Expected button containing “${text}”.`);
  return found as HTMLButtonElement;
}

const container = dom.window.document.getElementById('root');
assert.ok(container);
const root = createRoot(container);
const client = createExternalAppsClient(fixtureFetch);
const pause = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const settle = async () => act(async () => { await pause(25); await Promise.resolve(); await Promise.resolve(); });

try {
  await act(async () => { root.render(React.createElement(GmailWorkspace, { client, onDiscussMessage: (message) => discussedMessages.push(message.id), onAttachToResearch: (message, partId, name) => researchFiles.push({ id: message.id, partId, name }) })); });
  await settle();
  assert.deepEqual(operations, [], 'mounting and loading settings never reads Gmail provider data');

  assert.equal(button(container, 'Compose').disabled, false, 'interactive compose needs Google scopes, not the legacy proposal toggle');
  await act(async () => { button(container, 'Enable write proposals').click(); });
  await settle();
  assert.equal(writesEnabled, false, 'opening confirmation does not enable write capabilities');
  await act(async () => { button(container, 'Confirm write proposals').click(); await pause(); });
  await settle();
  assert.equal(writesEnabled, true);
  assert.equal(button(container, 'Compose').disabled, false);
  assert.equal(calls.some(({ url }) => url.includes('/api/deliveries/gmail/')), false, 'enabling writes never submits a draft or send');

  const initialCompose = button(container, 'Compose');
  initialCompose.focus();
  await act(async () => { initialCompose.click(); });
  await settle();
  const fullReader = container.querySelector<HTMLElement>('.external-provider-body');
  assert.ok(fullReader);
  assert.equal(fullReader.getAttribute('data-full-reader'), 'true', 'composer without loaded labels marks the full-reader layout');
  assert.ok(fullReader.classList.contains('external-provider-body-full-reader'));
  assert.equal(fullReader.querySelector<HTMLElement>('.external-provider-detail')?.style.gridColumn, '1 / -1', 'the no-label composer spans all desktop grid columns');
  assert.equal(fullReader.querySelector<HTMLElement>('.external-provider-nav')?.style.display, 'none');
  assert.equal(fullReader.querySelector<HTMLElement>('.external-provider-list')?.style.display, 'none');
  assert.equal(fullReader.querySelector('.external-back'), null, 'composer has no Back control that could bypass its close guard');
  assert.strictEqual(dom.window.document.activeElement, container.querySelector('[aria-label="Gmail composer"] input'), 'opening compose focuses its recipient field');
  await act(async () => { button(container, 'Close').click(); });
  await settle();
  assert.equal(container.querySelector('.external-provider-body'), null, 'closing the first composer returns to the pre-inbox surface');
  assert.strictEqual(dom.window.document.activeElement, initialCompose, 'closing to the pre-inbox surface restores focus to Compose');
  assert.deepEqual(operations, [], 'composing before inbox load makes no provider request');

  const readSwitch = container.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="Gmail read access"]');
  assert.ok(readSwitch);
  await act(async () => { readSwitch.click(); });
  await act(async () => { button(container, 'Confirm Gmail read access').click(); await pause(); });
  await settle();
  assert.deepEqual(operations, [], 'confirming read access alone does not fetch mailbox content');

  await act(async () => { button(container, 'Load inbox').click(); await pause(); });
  await settle();
  assert.deepEqual(operations, ['gmail.labels.list', 'gmail.search']);

  const firstMessageRow = button(container, 'Fixture subject');
  firstMessageRow.focus();
  await act(async () => { firstMessageRow.click(); await pause(); });
  await settle();
  assert.equal(container.querySelector('.external-provider-body')?.getAttribute('data-detail-open'), 'true');
  assert.ok(container.textContent?.includes('Fixture message body remains selected.'));
  const richBody = container.querySelector<HTMLElement>('.external-gmail-rich-body');
  assert.ok(richBody, 'operator sees the bounded HTML body');
  assert.equal(richBody.querySelector('a')?.getAttribute('href'), 'https://example.test/brief');
  assert.equal([...richBody.querySelectorAll('a')].find((link) => link.textContent === 'More detail')?.getAttribute('href'), 'https://example.test/more', 'protocol-relative email links open safely');
  assert.equal([...richBody.querySelectorAll('a')].find((link) => link.textContent === 'Unsafe link')?.hasAttribute('href'), false);
  assert.equal(richBody.querySelector('p')?.hasAttribute('style'), false, 'reader mode removes sender styling');
  assert.equal(richBody.querySelector('script'), null, 'email HTML never executes script');
  const loadedImage = container.querySelector<HTMLImageElement>('.external-gmail-rich-body img');
  assert.equal(loadedImage?.getAttribute('src'), 'https://tracker.example.test/open', 'images load in reader mode by default');
  assert.equal(loadedImage?.getAttribute('referrerpolicy'), 'no-referrer');
  await act(async () => { loadedImage?.dispatchEvent(new dom.window.Event('error')); });
  assert.ok(container.textContent?.includes('1 unavailable'));
  assert.equal(container.querySelector('.external-gmail-rich-body img'), null, 'failed remote images do not leave broken icons');
  await act(async () => { button(container, 'Hide images').click(); });
  assert.equal(container.querySelector('.external-gmail-rich-body img'), null, 'hiding images removes remote elements again');
  assert.equal(richBody.querySelector('script'), null, 'email HTML never executes script');
  assert.deepEqual(discussedMessages, [], 'opening a message never shares it with research');
  assert.equal(button(container, 'Set up local vault').disabled, false, 'a missing vault has an actionable control in the evidence section');
  await act(async () => { button(container, 'Set up local vault').click(); await pause(); });
  assert.ok(container.textContent?.includes('Restart God’s Eye to enable evidence review'));
  assert.equal(button(container, 'Restart required').disabled, true);
  assert.equal(calls.some(({ url }) => url === '/api/connectors/evidence/gmail/save'), false, 'preparing the vault never saves an email');
  await act(async () => { button(container, 'Discuss this email').click(); });
  assert.deepEqual(discussedMessages, ['mail-1'], 'selected mail is handed off only after an explicit click');
  await act(async () => { button(container, 'Use in Research').click(); await pause(); });
  await settle();
  assert.deepEqual(researchFiles.map(file => file.name), ['notes.txt'], 'a Gmail attachment enters Research only after its own click');
  assert.deepEqual(researchFiles[0], { id: 'mail-1', partId: 'part-1', name: 'notes.txt' });
  assert.equal(calls.some(call => call.url.includes('/parts/')), false, 'a draft must not fetch private bytes');
  assert.ok(container.textContent?.includes('Original layout'));
  assert.ok(container.textContent?.includes('Alex Chen'));
  assert.strictEqual(dom.window.document.activeElement, button(container, 'Back to messages'), 'selecting a message moves focus to Back');
  assert.deepEqual(operations, ['gmail.labels.list', 'gmail.search', 'gmail.message.get']);

  const selectedRow = button(container, 'Fixture subject');
  assert.equal(selectedRow.getAttribute('aria-current'), 'true');
  await act(async () => { button(container, 'Back to messages').click(); });
  await settle();
  assert.equal(container.querySelector('.external-provider-body')?.getAttribute('data-detail-open'), 'false');
  assert.equal(button(container, 'Fixture subject').getAttribute('aria-current'), 'true', 'back retains the selected row');
  assert.strictEqual(dom.window.document.activeElement, selectedRow, 'back restores focus to the selected row');
  assert.deepEqual(operations, ['gmail.labels.list', 'gmail.search', 'gmail.message.get'], 'back does not issue another provider read');

  const selectedRowAgain = button(container, 'Fixture subject');
  selectedRowAgain.focus();
  await act(async () => { selectedRowAgain.click(); await pause(); });
  await settle();
  const replyButton = button(container, 'Reply');
  replyButton.focus();
  await act(async () => { replyButton.click(); });
  await settle();
  assert.equal(container.querySelector('.external-provider-body')?.getAttribute('data-detail-open'), 'true');
  assert.equal(container.querySelector('.external-back'), null, 'composer never exposes a second close path');
  assert.strictEqual(dom.window.document.activeElement, container.querySelector('[aria-label="Gmail composer"] input'), 'opening reply focuses the composer recipient field');
  await act(async () => { button(container, 'Close').click(); });
  await settle();
  assert.equal(container.querySelector('.external-provider-body')?.getAttribute('data-detail-open'), 'true', 'closing reply returns to the selected reader');
  assert.ok(container.textContent?.includes('Fixture message body remains selected.'));
  assert.strictEqual(dom.window.document.activeElement, container.querySelector('.external-gmail-reader-heading'), 'closing reply returns focus to the reader heading');
  assert.deepEqual(operations, ['gmail.labels.list', 'gmail.search', 'gmail.message.get', 'gmail.message.get'], 'closing compose neither refetches nor saves');

  await act(async () => { button(container, 'Back to messages').click(); });
  await settle();
  assert.strictEqual(dom.window.document.activeElement, selectedRowAgain, 'back from the reader restores its selecting row');
  await act(async () => { button(container, 'Compose').click(); });
  assert.equal(container.querySelector('.external-provider-body')?.getAttribute('data-detail-open'), 'true');
  await act(async () => { button(container, 'Close').click(); });
  await settle();
  assert.equal(container.querySelector('.external-provider-body')?.getAttribute('data-detail-open'), 'false', 'new compose closes back to the list pane');
  assert.equal(button(container, 'Fixture subject').getAttribute('aria-current'), 'true', 'closing new compose retains the selection');
  assert.deepEqual(operations, ['gmail.labels.list', 'gmail.search', 'gmail.message.get', 'gmail.message.get'], 'new compose close does not re-read Gmail');

  await act(async () => { button(container, 'Compose').click(); });
  const toLabel = [...container.querySelectorAll('label')].find((label) => label.textContent?.trim().startsWith('To'));
  const toInput = toLabel?.querySelector('input');
  assert.ok(toInput);
  act(() => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set?.call(toInput, 'recipient@example.test');
    toInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    toInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  });
  await act(async () => { button(container, 'Send').click(); await pause(); });
  await settle();
  assert.match(container.textContent || '', /Awaiting approval · nothing sent/);
  assert.equal(button(container, 'Close').disabled, true, 'the native composer Close is disabled while approval is unresolved');

  const accessDetails = container.querySelector<HTMLDetailsElement>('.external-access-settings');
  assert.ok(accessDetails);
  if (!accessDetails.open) await act(async () => { accessDetails.querySelector('summary')?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });
  assert.ok(readSwitch);
  await act(async () => { readSwitch.click(); await pause(); });
  await settle();
  const pendingPane = container.querySelector<HTMLElement>('.external-provider-body');
  assert.equal(pendingPane?.getAttribute('data-detail-open'), 'true', 'read-off data scrubbing cannot hide an unresolved composer on mobile');
  assert.equal(pendingPane?.querySelector('.external-back'), null, 'read-off cannot expose a Back escape around the lock');
  assert.equal(button(container, 'Close').disabled, true, 'read-off preserves the native unresolved-approval close lock');
  assert.match(container.textContent || '', /Awaiting approval · nothing sent/);
  assert.equal(calls.some((call) => call.url === '/api/connectors/evidence/gmail/save'), false);
} finally {
  await act(async () => { root.unmount(); });
  dom.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
}

console.log('Gmail responsive pane back and compose-close preserve the fixture selection without extra reads or saves.');
