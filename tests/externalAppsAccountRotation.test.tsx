import { registerHooks } from 'node:module';
registerHooks({ load(url, context, next) { return url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context); } });
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { notifyConnectorChange } from '../src/platform/connectorChanges';

const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
const keys = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'] as const;
const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
  HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { createRoot } = await import('react-dom/client');
const { default: GmailWorkspace } = await import('../src/features/external-apps/ui/GmailWorkspace');
const { default: XWorkspace } = await import('../src/features/external-apps/ui/XWorkspace');
const { createExternalAppsClient } = await import('../src/features/external-apps/ui/client');

const a = 'a'.repeat(64), b = 'b'.repeat(64), owner = 'c'.repeat(64);
let email = 'first@example.test', generation = '1', writeOwner: string | undefined = owner;
let statusKey: string | undefined = a, settingsKey: string | undefined = b;
let pending = '', resume: (() => void) | undefined;
const writes: { url: string; headers: Headers }[] = [];
const reads: { operation: string; revision: string | null }[] = [];
let xCalls = 0;
const fakeFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const headers = new Headers(init?.headers);
  const revision = headers.get('X-GE-X-Read-Revision');
  const snapshot = { email, generation, writeOwner, statusKey };
  if (pending === url) {
    pending = '';
    await new Promise<void>(resolve => { resume = resolve; });
  }
  if (url === '/api/integrations/gmail/status') return Response.json({ connected: true, accountEmail: snapshot.email,
    connectionGeneration: snapshot.generation, writeOwner: snapshot.writeOwner, mailboxKey: snapshot.statusKey,
    readEnabled: true, sendEnabled: true, composeEnabled: true });
  if (url === '/api/connectors/settings/gmail/read') return Response.json({ readEnabled: true, labelsEnabled: true, mailboxKey: settingsKey });
  if (url === '/api/connectors/settings/gmail') return Response.json({ sendEnabled: true, draftEnabled: true });
  if (url === '/api/gmail/reply' || url === '/api/gmail/drafts' || url === '/api/deliveries/gmail/send') {
    writes.push({ url, headers });
    return Response.json({ error: 'Synthetic response lost' }, { status: 503 });
  }
  if (url === '/api/integrations/x/status') return Response.json({ connected: true, username: snapshot.statusKey === a ? 'old' : 'new', readRevision: snapshot.statusKey });
  if (url === '/api/connectors/settings/x/read') return Response.json({ readEnabled: true, followingEnabled: true,
    readRevision: revision === 'request' ? settingsKey : undefined });
  if (url === '/api/connectors/invoke') {
    const { operationId } = JSON.parse(String(init?.body));
    const gmail = operationId.startsWith('gmail.');
    reads.push({ operation: operationId, revision: gmail ? headers.get('X-GE-Mailbox') : revision });
    const message = { id: 'fixture-message', threadId: 'fixture-thread', labelIds: ['INBOX'], subject: 'Private subject A',
      from: 'Private sender A', bodyText: 'Private source A', mailboxKey: a, readRevision: b };
    const post = { id: '12345', author: { name: 'Synthetic' }, text: snapshot.statusKey === a ? 'Old post' : 'New post',
      textTruncated: false, url: 'https://x.com/fixture/status/12345', media: [], hashtags: [], links: [], references: [] };
    if (!gmail) {
      if (revision !== snapshot.statusKey) return Response.json({ code: 'connection_changed' }, { status: 409 });
      xCalls++;
    }
    const result = operationId === 'gmail.labels.list' ? { labels: [{ id: 'INBOX', type: 'system', name: 'Inbox' }] }
      : operationId === 'gmail.search' ? { messages: [message] }
      : operationId === 'gmail.message.get' ? { message }
      : operationId === 'x.post' ? { post, warnings: [] } : { posts: [post], pagination: {}, warnings: [] };
    return Response.json({ status: 'completed', operationId, result });
  }
  if (url.startsWith('/api/connectors/evidence/x/')) {
    reads.push({ operation: url.split('/').pop()!, revision });
    return Response.json({ error: 'Synthetic preview failure' }, { status: 403 });
  }
  throw Error('Unexpected fixture URL ' + url);
};
globalThis.fetch = fakeFetch;
const client = createExternalAppsClient(fakeFetch);
const container = dom.window.document.getElementById('root')!;
const root = createRoot(container);
const button = (label: string) => [...container.querySelectorAll('button')].find(node => node.textContent?.trim() === label);
const click = async (label: string) => {
  const node = button(label);
  assert.ok(node && !node.disabled, 'Missing or disabled ' + label);
  await act(async () => node.click());
};
const fill = async (selector: string, value: string) => {
  const field = container.querySelector(selector);
  assert.ok(field, selector);
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
};
const refresh = async (provider: 'gmail' | 'x') => act(async () => notifyConnectorChange(provider));
try {
  await act(async () => root.render(<GmailWorkspace client={client} />));
  assert.match(container.textContent!, /could not be verified/);
  assert.equal(button('Load inbox'), undefined);
  assert.ok(button('Compose')?.disabled, 'a conflicting account cannot own a new composition');
  for (statusKey of [undefined, 'short', 'g'.repeat(64)]) {
    settingsKey = statusKey;
    await refresh('gmail');
    assert.equal(button('Load inbox'), undefined);
  }
  assert.equal(reads.length, 0);
  statusKey = settingsKey = a;
  writeOwner = undefined;
  await refresh('gmail');
  assert.ok(button('Compose')?.disabled);
  writeOwner = owner;
  await refresh('gmail');
  await click('Load inbox');
  const row = container.querySelector<HTMLButtonElement>('.external-list-row');
  assert.ok(row);
  await act(async () => row.click());
  await click('Reply');
  assert.deepEqual(reads.map(read => read.revision), [a, a, a]);
  await fill('textarea', 'Unsent private text');
  const oldSend = button('Send')!, oldDraft = button('Save draft')!;
  pending = '/api/integrations/gmail/status';
  await refresh('gmail');
  assert.equal(button('Send'), undefined);
  assert.ok(button('Compose')?.disabled);
  email = 'second@example.test';
  writeOwner = 'd'.repeat(64);
  statusKey = settingsKey = b;
  await refresh('gmail');
  await act(async () => { resume!(); oldSend.click(); oldDraft.click(); });
  assert.match(container.textContent!, /Return to the original account/);
  assert.doesNotMatch(container.innerHTML, /Private sender|Private subject|Unsent private|Private source/);
  assert.equal(writes.length, 0);
  assert.equal(button('Discard local copy and close'), undefined);
  assert.ok(button('Load inbox'), 'the new account can use its own inbox');
  await click('Compose');
  assert.equal(container.querySelector('textarea')?.value, '', 'the replacement account starts a clean composition');
  await fill('textarea', 'Private work B');
  await click('Close');
  email = 'first@example.test';
  writeOwner = owner;
  statusKey = settingsKey = a;
  await refresh('gmail');
  assert.equal(container.querySelector('textarea')?.value, 'Unsent private text');
  await click('Send');
  assert.equal(writes[0].url, '/api/gmail/reply');
  assert.equal(writes[0].headers.get('X-GE-Gmail-Owner'), owner);
  assert.equal(writes[0].headers.get('X-GE-Mailbox'), a);
  assert.ok(button('Check same send request'));
  generation = '2';
  writeOwner = 'e'.repeat(64);
  statusKey = settingsKey = b;
  await refresh('gmail');
  assert.equal(button('Check same send request'), undefined);
  assert.equal(container.querySelector('textarea')?.readOnly, true);
  assert.equal(container.querySelector('textarea')?.value, 'Unsent private text');
  await click('Discard local copy and close');
  await click('Compose');
  await fill('textarea', 'New private message');
  await click('Save draft');
  assert.equal(writes[1].headers.get('X-GE-Gmail-Owner'), writeOwner);
  assert.equal(writes[1].headers.has('X-GE-Mailbox'), false);
  assert.equal(writes.length, 2);

  statusKey = a;
  await act(async () => root.render(<XWorkspace active gatewayMounted client={client} />));
  await click('Account tools');
  assert.equal(button('Load home timeline'), undefined);
  assert.match(container.textContent!, /could not be verified/);
  settingsKey = a;
  await click('Check account');
  assert.match(container.textContent!, /@old/);
  statusKey = settingsKey = b; // The local change notification has not arrived.
  await click('Load home timeline');
  assert.equal(reads.at(-1)?.revision, a);
  assert.equal(xCalls, 0);
  assert.doesNotMatch(container.textContent!, /New post/);
  assert.match(container.textContent!, /@new/);
  await click('Mentions');
  await click('Load mentions');
  await click('Review save as evidence');
  await click('Search');
  await fill('#x-read-search', 'Synthetic query');
  await act(async () => { container.querySelector('form')!.dispatchEvent(new dom.window.Event('submit', { cancelable: true, bubbles: true })); });
  await act(async () => root.render(<XWorkspace active gatewayMounted client={client} openResearchItem={{ id: '12345', sequence: 1 }} />));
  assert.deepEqual(reads.slice(-4), ['x.mentions', 'preview', 'x.search', 'x.post'].map(operation => ({ operation, revision: b })));
  await click('Timeline');
  pending = '/api/connectors/invoke';
  await act(async () => { button('Load home timeline')!.click(); });
  statusKey = settingsKey = a;
  await refresh('x');
  await act(async () => resume!());
  assert.match(container.textContent!, /@old/);
  assert.doesNotMatch(container.textContent!, /New post/);
  assert.equal(reads.filter(({ operation }) => operation === 'x.post').length, 1, 'no paid citation replay');
} finally {
  await act(async () => root.unmount());
  dom.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
}
