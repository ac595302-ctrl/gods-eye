import { registerHooks } from 'node:module';
registerHooks({ load(url, context, next) { return url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context); } });
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { AgentSend } from '../src/features/external-apps/ui/agents/agentClient';
import type { ResearchAttachment } from '../src/shared/externalResearch';

const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost:3000/', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, localStorage: dom.window.localStorage, requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window), cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true, fetch: async () => { throw Error('Unexpected live request in agent fixture.'); } })) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const [{ createRoot }, { default: AgentWorkspace }, { createAgentMockClient }] = await Promise.all([
  import('react-dom/client'), import('../src/features/external-apps/ui/agents/AgentWorkspace'), import('./e2e/fixtures/agentMockClient'),
]);
const { client, handle } = createAgentMockClient();
const a = handle.seed('codex', 'First chat', 2), b = handle.seed('codex', 'Second chat', 2);
const attachment: ResearchAttachment = { id: 'private-file-a', name: 'private-a.txt', mime: 'text/plain', size: 12, kind: 'text' };
let finishUpload!: (file: ResearchAttachment) => void;
client.upload = () => new Promise(resolve => { finishUpload = resolve; });
const sends: Array<{ id: string; body: AgentSend }> = [], rewinds: string[] = [];
let finishSend: (() => void) | undefined;
client.send = async (_engine, id, body) => { sends.push({ id, body }); await new Promise<void>(resolve => { finishSend = resolve; }); };
let finishRewind: (() => void) | undefined;
client.rewind = async (_engine, id) => { rewinds.push(id); await new Promise<void>(resolve => { finishRewind = resolve; }); };
const baseCaps = client.capabilities.bind(client);
client.capabilities = async (...args) => ({ ...await baseCaps(...args), rewind: true, plan: true });

const container = document.getElementById('root')!, root = createRoot(container);
const pause = (ms = 5) => new Promise(resolve => setTimeout(resolve, ms));
const settle = async () => act(async () => { await pause(); });
const button = (name: string) => {
  const node = [...container.querySelectorAll<HTMLButtonElement>('button')].find(item => item.getAttribute('aria-label') === name || item.textContent?.trim() === name);
  assert.ok(node, `Expected ${name}`); return node;
};
const chat = (title: string) => {
  const node = [...container.querySelectorAll<HTMLButtonElement>('button.agent-chat')].find(item => item.title === title);
  assert.ok(node, `Expected ${title}`); return node;
};
const field = (label = 'Message Codex') => {
  const node = container.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`);
  assert.ok(node, `${label} not found`); return node;
};
const type = async (text: string, label?: string) => act(async () => {
  const element = field(label);
  Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')!.set!.call(element, text);
  element.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
});
const click = async (node: HTMLButtonElement) => act(async () => { node.click(); });
const open = async (title: string) => {
  const list = container.querySelector('nav.agent-list');
  if (list?.hasAttribute('hidden')) await click(button('Show the chats'));
  await click(chat(title)); await settle();
};

try {
  await act(async () => root.render(<AgentWorkspace engine="codex" active client={client} />));
  await settle(); await open('First chat');
  await type('First draft');
  const input = container.querySelector<HTMLInputElement>('input[type="file"]'); assert.ok(input);
  Object.defineProperty(input, 'files', { configurable: true, value: [new dom.window.File(['private text'], attachment.name, { type: attachment.mime })] });
  await act(async () => input.dispatchEvent(new dom.window.Event('change', { bubbles: true })));
  assert.ok(finishUpload);
  await act(async () => field().dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  assert.equal(sends.length, 0, 'Enter cannot send while the current attachment is unresolved');
  await open('Second chat'); await type('Second draft');
  await act(async () => finishUpload(attachment));
  assert.equal(field().value, 'Second draft');
  assert.doesNotMatch(container.textContent!, /private-a\.txt/);
  await open('First chat');
  assert.equal(field().value, 'First draft');
  assert.match(container.textContent!, /private-a\.txt/);
  await click(button('Send'));
  assert.deepEqual(sends.map(call => [call.id, call.body.text, call.body.attachments]), [[a, 'First draft', [attachment.id]]]);
  await open('Second chat'); assert.equal(field().value, 'Second draft');
  await act(async () => finishSend!());
  assert.equal(field().value, 'Second draft', 'a delayed send must not clear the current chat');
  await open('First chat'); assert.equal(field().value, '');
  await type('Starting another message'); await click(button('Send'));
  await type('Additional words typed while sending');
  await act(async () => finishSend!());
  assert.equal(field().value, 'Additional words typed while sending');

  await click(button('Change and send again')); await type('Edited message from first chat', 'Change your message');
  await click(button('Send again')); assert.deepEqual(rewinds, [a]);
  await open('Second chat'); assert.equal(field().value, 'Second draft');
  await act(async () => finishRewind!());
  assert.equal(sends.at(-1)?.id, a); assert.equal(sends.at(-1)?.body.text, 'Edited message from first chat');
  assert.equal(field().value, 'Second draft');
  await act(async () => finishSend!());
  assert.equal(field().value, 'Second draft');
  await click(button('Send'));
  assert.deepEqual(sends.at(-1), { id: b, body: { text: 'Second draft', model: 'codex-fixture-large', effort: 'medium', mode: 'default' } });
  await act(async () => finishSend!());
  assert.equal(field().value, '');
  await open('First chat'); assert.equal(field().value, 'Additional words typed while sending');

  // The first Send includes a delayed session creation. A later selection must remain open.
  const create = client.create.bind(client);
  let finishCreate!: () => void;
  client.create = async (...args) => { await new Promise<void>(resolve => { finishCreate = resolve; }); return create(...args); };
  const nav = container.querySelector('nav.agent-list');
  if (nav?.hasAttribute('hidden')) await click(button('Show the chats'));
  await click(button('New chat')); await type('New unsent chat');
  await click(button('Send')); assert.ok(finishCreate);
  await open('Second chat'); await type('Newer draft in second chat');
  await act(async () => finishCreate());
  const created = sends.at(-1)!;
  assert.notEqual(created.id, a); assert.notEqual(created.id, b);
  assert.equal(created.body.text, 'New unsent chat');
  assert.equal(field().value, 'Newer draft in second chat');
  await act(async () => finishSend!());
  assert.equal(field().value, 'Newer draft in second chat');
  // Report Studio opens a fresh composer, even if an earlier new chat has private files uploading.
  client.create = create;
  if (nav?.hasAttribute('hidden')) await click(button('Show the chats'));
  await click(button('New chat')); await type('Private manual message');
  const localFile: ResearchAttachment = { ...attachment, id: 'private-unsent-file', name: 'private-unsent.txt' };
  const localPicker = container.querySelector<HTMLInputElement>('input[type="file"]'); assert.ok(localPicker);
  Object.defineProperty(localPicker, 'files', { configurable: true, value: [new dom.window.File(['private material'], localFile.name, { type: localFile.mime })] });
  await act(async () => localPicker.dispatchEvent(new dom.window.Event('change', { bubbles: true })));
  await act(async () => { field().dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true })); });
  assert.ok(button('Plan first'));
  const sendsBeforeHandoffs = sends.length;
  const firstHandoff = { sequence: Date.now() - 2000, text: 'First report publication draft' };
  const secondHandoff = { sequence: Date.now(), text: 'Second report publication draft' };
  await act(async () => root.render(<AgentWorkspace engine="codex" active client={client} prefill={firstHandoff} />));
  assert.equal(field().value, firstHandoff.text);
  assert.doesNotMatch(container.textContent!, /private-unsent\.txt/);
  await act(async () => root.render(<AgentWorkspace engine="codex" active client={client} prefill={secondHandoff} />));
  assert.equal(field().value, secondHandoff.text);
  await act(async () => finishUpload(localFile));
  assert.equal(field().value, secondHandoff.text);
  assert.doesNotMatch(container.textContent!, /private-unsent\.txt/);
  assert.equal(sends.length, sendsBeforeHandoffs, 'handoffs cannot send automatically');
  const chooseDraft = async (label: string) => {
    if (nav?.hasAttribute('hidden')) await click(button('Show the chats'));
    await click(button(label)); await settle();
  };
  await chooseDraft('New chat draft, Unsent');
  assert.equal(field().value, 'Private manual message'); assert.match(container.textContent!, /private-unsent\.txt/);
  await chooseDraft(`Report Studio draft, ${new Date(firstHandoff.sequence).toLocaleTimeString()}`);
  assert.equal(field().value, firstHandoff.text); assert.doesNotMatch(container.textContent!, /private-unsent\.txt/);
  await click(button('Send')); await settle();
  assert.equal(sends.at(-1)?.body.mode, 'default');
  assert.equal(sends.at(-1)?.body.text, firstHandoff.text); assert.equal(sends.at(-1)?.body.attachments, undefined);
  await act(async () => finishSend!());
  await chooseDraft(`Report Studio draft, ${new Date(secondHandoff.sequence).toLocaleTimeString()}`);
  assert.equal(field().value, secondHandoff.text); assert.doesNotMatch(container.textContent!, /private-unsent\.txt/);
  await click(button('Send')); await settle();
  assert.equal(sends.at(-1)?.body.text, secondHandoff.text); assert.equal(sends.at(-1)?.body.attachments, undefined);
  await act(async () => finishSend!());
  await chooseDraft('New chat draft, Unsent');
  assert.equal(field().value, 'Private manual message'); assert.match(container.textContent!, /private-unsent\.txt/);
  assert.ok(button('Plan first'));
  await click(button('Send')); await settle();
  assert.equal(sends.at(-1)?.body.mode, 'plan');
  assert.deepEqual(sends.at(-1)?.body.attachments, [localFile.id]);
  await act(async () => finishSend!());
  console.log('Agent chat draft ownership: delayed uploads, delayed sends, edits, per-chat recovery and isolated Report Studio handoffs passed.');
} finally {
  await act(async () => root.unmount()); dom.window.close();
}
