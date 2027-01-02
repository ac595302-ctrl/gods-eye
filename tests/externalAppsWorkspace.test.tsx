import { registerHooks } from 'node:module';
// Component stylesheets are not JavaScript; load them as empty modules (as other rendered tests do).
registerHooks({load(url,context,next){return url.endsWith('.css')?{format:'module',source:'',shortCircuit:true}:next(url,context);}});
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

const [{ createRoot }, { default: ExternalAppsWorkspace }, { createExternalAppsClient }] = await Promise.all([
  import('react-dom/client'),
  import('../src/features/external-apps/ui'),
  import('../src/features/external-apps/ui/client'),
]);

const {onConnectorChange}=await import('../src/platform/connectorChanges');
let xChanges=0;
const stopWatchingX=onConnectorChange('x',()=>{xChanges++;});
type Call = { url: string; init?: RequestInit };
const calls: Call[] = [];
const sendBodies: Array<Record<string, unknown>> = [];
const evidencePreviewBodies: Array<Record<string, unknown>> = [];
const evidenceSaveBodies: Array<Record<string, unknown>> = [];
let readsEnabled = false;
let sendAttempts = 0;
let xConnected = true;
let xReadsEnabled = false;
let xReadAttempts = 0;
let xUnavailableAttempts = 0;
let deferXTimeline = false;
let finishDeferredXTimeline: ((response: Response) => void) | null = null;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const fakeFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  calls.push({ url, init });
  if (url === '/api/integrations/gmail/status') {
    return jsonResponse({ connected: true, accountEmail: 'operator@example.test', connectionGeneration: 'gmail-generation-1',
      writeOwner: 'f'.repeat(64), mailboxKey: readsEnabled ? 'a'.repeat(64) : undefined, evidenceSaveEnabled: true, scopes: [], missingScopes: [], readEnabled: true, sendEnabled: true, composeEnabled: true });
  }
  if (url === '/api/connectors/evidence/gmail/preview') {
    const request = JSON.parse(String(init?.body)) as { messageId: string; retention: string };
    evidencePreviewBodies.push(request as unknown as Record<string, unknown>);
    return jsonResponse({ previewToken: 'a'.repeat(60), preview: { schemaVersion: 1, connectorId: 'gmail', accountId: 'operator@example.test', remoteId: request.messageId,
      contentRevision: 'b'.repeat(64), sourceRevisionNumber: 1, observedAt: '2026-09-25T00:00:00.000Z', title: 'Provider subject',
      selectedText: 'Provider body text', attachments: [], previewDigest: 'a'.repeat(64),
      policy: { retention: '30_days', exportPolicy: 'prohibited', modelProcessing: 'local_only', automaticModelProcessing: false,
        projectionPolicy: 'observations_only', materializeCanonical: false, automaticNeuralMapPromotion: false,
        readerIntelProjection: 'disabled', automaticReaderIntelProjection: false } } });
  }
  if (url === '/api/connectors/evidence/gmail/save') {
    evidenceSaveBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return jsonResponse({ state: 'created', sourceId: 'saved-evidence-fixture', contentRevision: 'b'.repeat(64), sourceRevisionNumber: 1,
      generation: 0, automaticReaderIntelProjection: false, canonicalObjectsCreated: 0, canonicalRelationsCreated: 0 }, 201);
  }
  if (url === '/api/connectors/settings/gmail/read') {
    if (init?.method === 'PATCH') readsEnabled = Boolean(JSON.parse(String(init.body)).enabled);
    return jsonResponse({ readEnabled: readsEnabled, labelsEnabled: readsEnabled, mailboxKey: readsEnabled ? 'a'.repeat(64) : undefined });
  }
  if (url === '/api/connectors/settings/gmail') return jsonResponse({ sendEnabled: true, draftEnabled: true });
  if (url === '/api/connectors/invoke') {
    const request = JSON.parse(String(init?.body)) as { operationId: string; input: Record<string, unknown> };
    if (request.operationId === 'x.timeline') {
      xReadAttempts += 1;
      if (deferXTimeline) return new Promise<Response>((resolve) => { finishDeferredXTimeline = resolve; });
      return jsonResponse({ code: 'provider_error', error: 'X API tier does not include the home timeline endpoint.' }, 403);
    }
    if (request.operationId === 'x.mentions') {
      xUnavailableAttempts += 1;
      return jsonResponse({ code: 'invalid_input', error: 'Unknown connector operation: x.mentions' }, 400);
    }
    const results: Record<string, unknown> = {
      'gmail.labels.list': {
        labels: [
          { id: 'INBOX', name: 'Inbox', type: 'system' },
          { id: 'STARRED', name: 'Starred', type: 'system' },
        ],
      },
      'gmail.search': {
        messages: [{ id: 'message-fixture', threadId: 'thread-fixture', labelIds: ['INBOX'], from: 'sender@example.test', subject: 'Fixture subject', receivedAt: '2026-09-24T12:00:00.000Z', snippet: 'Fixture preview' }],
      },
      'gmail.message.get': {
        message: { id: 'message-fixture', threadId: 'thread-fixture', labelIds: ['INBOX'], from: 'sender@example.test', subject: 'Fixture subject', bodyText: 'Fixture message body' },
      },
      'gmail.thread.get': {
        threadId: 'thread-fixture',
        messages: [
          { id: 'message-fixture', threadId: 'thread-fixture', labelIds: ['INBOX'], from: 'sender@example.test', subject: 'Fixture subject', bodyText: 'Fixture message body' },
          { id: 'reply-fixture', threadId: 'thread-fixture', labelIds: ['INBOX'], from: 'operator@example.test', subject: 'Re: Fixture subject', bodyText: 'Fixture thread reply' },
        ],
        truncated: false,
      },
    };
    const result = results[request.operationId];
    if (result === undefined) return jsonResponse({ code: 'invalid_input', error: `Unknown connector operation ${request.operationId}` }, 400);
    return jsonResponse({ status: 'completed', operationId: request.operationId, result });
  }
  if (url === '/api/integrations/x/status') return jsonResponse({ connected: xConnected, username: 'fixture-account', readRevision: xReadsEnabled ? 'd'.repeat(64) : undefined });
  if (url === '/api/connectors/settings/x/read') {
    if (init?.method === 'PATCH') xReadsEnabled = Boolean(JSON.parse(String(init.body)).enabled);
    return jsonResponse({ readEnabled: xReadsEnabled, followingEnabled: xReadsEnabled, readRevision: xReadsEnabled ? 'd'.repeat(64) : undefined });
  }
  if (url === '/api/deliveries/gmail/send') {
    sendAttempts += 1;
    sendBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    if (sendAttempts === 1) return jsonResponse({ error: 'Temporary response failure.' }, 503);
    return jsonResponse({ status: 'awaiting_approval', approvalId: 'approval-fixture' }, 202);
  }
  if (url === '/api/deliveries/gmail/approvals/approval-fixture') return jsonResponse({ status: 'sent', messageId: 'confirmed-message-fixture' });
  throw new Error(`Unexpected fake fetch request: ${url}`);
};
Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: fakeFetch });

function button(container: HTMLElement, text: string) {
  const found = [...container.querySelectorAll('button')].find((element) => element.textContent?.trim() === text || element.textContent?.includes(text));
  assert.ok(found, `Expected button “${text}”.`);
  return found as HTMLButtonElement;
}

function field(container: HTMLElement, labelText: string) {
  const label = [...container.querySelectorAll('label')].find((element) => element.textContent?.trim().startsWith(labelText));
  assert.ok(label, `Expected field label “${labelText}”.`);
  const control = label.querySelector('input, textarea');
  assert.ok(control, `Expected an input under “${labelText}”.`);
  return control as HTMLInputElement | HTMLTextAreaElement;
}

function setControlValue(control: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = control instanceof dom.window.HTMLTextAreaElement
    ? dom.window.HTMLTextAreaElement.prototype
    : dom.window.HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(control, value);
    control.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    control.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  });
}

const container = dom.window.document.getElementById('root');
assert.ok(container);
const root = createRoot(container);
const pause = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const settle = async () => act(async () => { await pause(); await Promise.resolve(); await Promise.resolve(); });
const testClient = createExternalAppsClient(fakeFetch);

try {
  await act(async () => { root.render(React.createElement(ExternalAppsWorkspace, { client: testClient })); });
  await settle();
  assert.equal(container.querySelector('[data-public-product="external-apps"]')?.getAttribute('data-module-state'), 'active');
  // The window opens on the shared inbox (20 Dec 2026); Gmail is one click away.
  assert.equal(container.querySelector('#external-apps-tab-inbox')?.getAttribute('aria-selected'), 'true');
  await act(async () => { container.querySelector<HTMLButtonElement>('#external-apps-tab-gmail')?.click(); });
  await settle();
  assert.ok(container.querySelector('header #gmail-search'), 'Gmail search uses the compact shared header');
  assert.equal(calls.some((call) => call.url === '/api/connectors/invoke'), false, 'mounting performs no Gmail or X data reads');

  const xTab = container.querySelector<HTMLButtonElement>('#external-apps-tab-x');
  assert.ok(xTab);
  await act(async () => { xTab.click(); });
  await settle();
  const readingSource = container.querySelector('nav[aria-label="X reading source"]');
  assert.equal(readingSource, null, 'one stream replaces source mode switches');
  assert.equal(button(container, 'Account tools').getAttribute('aria-expanded'), 'false', 'without an account the local reader opens first');
  assert.equal(container.querySelector('header #gmail-search'), null);
  assert.equal(calls.some(call => call.url === '/api/integrations/x/status' || call.url === '/api/connectors/invoke'), false);
  await act(async () => { button(container, 'Account tools').click(); });
  await settle();
  assert.ok(container.querySelector('header #x-read-search'), 'X search replaces Gmail search without a duplicate app-tab row');
  const xPanel = container.querySelector<HTMLElement>('#external-apps-panel-x');
  assert.ok(xPanel);
  assert.match(xPanel.textContent || '', /X read gateway unavailable/);
  assert.equal(calls.some((call) => call.url === '/api/integrations/x/status' || call.url === '/api/connectors/invoke'), false,
    'an unmounted X gateway performs no status or provider request, even when its tab is opened');
  assert.equal([...xPanel.querySelectorAll('button')].some((element) => /Load timeline|Load mentions/.test(element.textContent || '')), false);
  await act(async () => { container.querySelector<HTMLButtonElement>('#external-apps-tab-gmail')?.click(); });
  await settle();

  const readSwitch = container.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="Gmail read access"]');
  assert.ok(readSwitch);
  assert.equal(readSwitch.getAttribute('aria-checked'), 'false', 'Gmail reads reflect the default-off operator setting');
  await act(async () => { readSwitch.click(); });
  assert.ok(container.textContent?.includes('Confirm Gmail read access'));
  assert.equal(calls.some((call) => call.url === '/api/connectors/settings/gmail/read' && call.init?.method === 'PATCH'), false,
    'the switch requires confirmation before the setting changes');
  await act(async () => { button(container, 'Confirm Gmail read access').click(); await pause(); });
  await settle();
  assert.equal(readSwitch.getAttribute('aria-checked'), 'true');
  assert.equal(calls.some((call) => call.url === '/api/connectors/invoke'), false, 'enabling the setting does not itself read the mailbox');

  await act(async () => { button(container, 'Load inbox').click(); await pause(); });
  await settle();
  const gmailOperations = () => calls.filter((call) => call.url === '/api/connectors/invoke').map((call) => JSON.parse(String(call.init?.body)).operationId as string);
  assert.deepEqual(gmailOperations(), ['gmail.labels.list', 'gmail.search']);
  await act(async () => { button(container, 'Fixture subject').click(); await pause(); });
  await settle();
  assert.ok(container.textContent?.includes('Fixture message body'));
  assert.deepEqual(gmailOperations(), ['gmail.labels.list', 'gmail.search', 'gmail.message.get']);
  await act(async () => { button(container, 'Review save').click(); await pause(); });
  await settle();
  assert.ok(container.textContent?.includes('Nothing is saved until you confirm.'));
  assert.ok(container.textContent?.includes('no AI reads it on its own'));
  assert.equal(evidencePreviewBodies.length, 1);
  const reviewRequest = evidencePreviewBodies[0] as { messageId: string; retention: string };
  assert.equal(reviewRequest.messageId, 'message-fixture');
  assert.equal(reviewRequest.retention, '30_days');
  assert.ok(!('item' in reviewRequest), 'the browser never supplies private Gmail text or account identity for attestation');
  await act(async () => { button(container, 'Confirm save to evidence').click(); await pause(); });
  await settle();
  assert.equal(evidenceSaveBodies.length, 1);
  assert.equal(evidenceSaveBodies[0]?.confirmed, true);
  assert.equal(evidenceSaveBodies[0]?.previewDigest, 'a'.repeat(64));
  assert.equal(evidenceSaveBodies[0]?.previewToken, 'a'.repeat(60));
  assert.ok(!('item' in evidenceSaveBodies[0]!), 'save uses only the sealed provider snapshot');
  assert.ok(container.textContent?.includes('Saved as evidence. The Reader does not analyze it.'));
  assert.equal(calls.some((call) => /reader.?intel/i.test(call.url)), false, 'evidence save never invokes Reader Intel');
  await act(async () => { button(container, 'Load full thread').click(); await pause(); });
  await settle();
  assert.ok(container.textContent?.includes('Fixture thread reply'));
  assert.deepEqual(gmailOperations(), ['gmail.labels.list', 'gmail.search', 'gmail.message.get', 'gmail.thread.get']);

  await act(async () => { button(container, 'Compose').click(); });
  setControlValue(field(container, 'To'), 'recipient@example.test');
  setControlValue(field(container, 'Subject'), 'Approval-gated fixture');
  setControlValue(field(container, 'Message'), 'No provider action until approved.');
  await act(async () => { button(container, 'Send').click(); await pause(); });
  await settle();
  assert.match(container.textContent || '', /Approval request outcome unknown/);
  assert.equal(container.textContent?.includes('Sent · confirmed receipt'), false, 'a failed response is never described as sent');
  const retry = button(container, 'Check same send request');
  assert.equal(retry.disabled, false);
  assert.equal(field(container, 'To').disabled, true, 'an uncertain write locks the reviewed payload');
  await act(async () => { retry.click(); await pause(); });
  await settle();
  assert.match(container.textContent || '', /Awaiting approval · nothing sent/);
  assert.equal(container.textContent?.includes('Sent · confirmed receipt'), false, 'approval acceptance is not a provider receipt');
  assert.equal(sendBodies.length, 2);
  const direct = calls.filter(call => call.url === '/api/deliveries/gmail/send');
  assert.deepEqual(direct.map(call => new Headers(call.init?.headers).get('X-GE-Gmail-Owner')), Array(2).fill('f'.repeat(64)));
  const evidence = calls.filter(call => call.url.startsWith('/api/connectors/evidence/gmail/'));
  assert.deepEqual(evidence.map(call => new Headers(call.init?.headers).get('X-GE-Mailbox')), Array(evidence.length).fill('a'.repeat(64)));
  assert.equal(sendBodies[0]?.requestKey, sendBodies[1]?.requestKey, 'reconciliation retries reuse the same idempotency key');
  assert.equal(sendBodies[1]?.to instanceof Array && sendBodies[1]?.to[0], 'recipient@example.test');

  const composerBeforeReadDisable = container.querySelector('[aria-label="Gmail composer"]');
  assert.ok(composerBeforeReadDisable);
  await act(async () => { readSwitch.click(); await pause(); });
  await settle();
  assert.equal(readSwitch.getAttribute('aria-checked'), 'false');
  assert.strictEqual(container.querySelector('[aria-label="Gmail composer"]'), composerBeforeReadDisable,
    'turning reads off scrubs the mailbox but preserves an unresolved approval for reconciliation');
  const gmailPanel = container.querySelector<HTMLElement>('#external-apps-panel-gmail');
  assert.ok(gmailPanel);
  assert.equal(gmailPanel.querySelector('.external-provider-body')?.getAttribute('data-detail-open'), 'true',
    'an unresolved composer stays visible in the narrow reader even with mailbox reads disabled');
  assert.equal(gmailPanel.querySelector('.external-back'), null,
    'no header Back action can bypass the composer-owned unresolved approval lock');
  assert.equal(button(container, 'Close').disabled, true,
    'the existing composer Close remains locked until the pending proposal is reconciled');
  assert.match(container.textContent || '', /Awaiting approval · nothing sent/);

  await act(async () => { button(container, 'Check approval outcome').click(); await pause(); });
  await settle();
  assert.match(container.textContent || '', /Sent · confirmed receipt/);
  assert.ok(calls.some((call) => call.url === '/api/deliveries/gmail/approvals/approval-fixture'));

  await act(async () => { root.render(React.createElement(ExternalAppsWorkspace, { client: testClient, xReadGatewayMounted: true })); });
  await settle();
  await act(async () => { xTab.click(); await pause(); });
  await settle();
  await act(async () => { button(container, 'Account tools').click(); });
  const xHeader = container.querySelector<HTMLElement>('.external-header-controls');
  assert.ok(xHeader);
  const xReadSwitch = xHeader.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="X read access"]');
  assert.ok(xReadSwitch);
  const headerDetails = xHeader.querySelector<HTMLDetailsElement>('details');
  assert.ok(headerDetails);
  headerDetails.open = true;
  await act(async () => { dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  assert.equal(headerDetails.open, false, 'Escape dismisses the header disclosure without changing consent');
  assert.strictEqual(dom.window.document.activeElement, headerDetails.querySelector('summary'), 'Escape returns focus to the compact indicator');
  assert.equal(xReadSwitch.getAttribute('aria-checked'), 'false', 'X reads are default-off even when the gateway is mounted');
  assert.equal(xPanel.textContent?.includes('Load home timeline'), false);
  await act(async () => { xReadSwitch.click(); });
  assert.match(xHeader.textContent || '', /Confirm X read access/);
  assert.equal(calls.some((call) => call.url === '/api/connectors/settings/x/read' && call.init?.method === 'PATCH'), false,
    'enabling X requires a second explicit confirmation');
  await act(async () => { button(xHeader, 'Confirm X read access').click(); await pause(); });
  await settle();
  assert.equal(xReadSwitch.getAttribute('aria-checked'), 'true');
  assert.equal(xChanges,1,'confirming the X switch invalidates Feed in the same renderer');
  assert.equal(xReadAttempts, 0, 'enabling X does not automatically fetch posts');
  await act(async () => { button(xPanel, 'Load home timeline').click(); await pause(); });
  await settle();
  assert.match(xPanel.textContent || '', /X does not allow this for your account/);
  assert.match(xPanel.textContent || '', /the plan of the account/);
  assert.equal(xPanel.textContent?.includes('Fixture subject'), false, 'a denied X read does not fall back to Gmail or sample posts');
  assert.equal(xReadAttempts, 1);
  assert.equal([...xPanel.querySelectorAll('button')].some((element) => /\bPost\b|Like|Repost/.test(element.textContent || '')), false,
    'the X workspace exposes no write or engagement actions');

  await act(async () => { button(xPanel, 'Mentions').click(); });
  await settle();
  await act(async () => { button(xPanel, 'Load mentions').click(); await pause(); });
  await settle();
  assert.match(xPanel.textContent || '', /This version cannot read this part of X/);
  const unavailableButton = button(xPanel, 'Read unavailable');
  assert.equal(unavailableButton.disabled, true, 'an unmounted read operation is gated after its explicit availability response');
  await act(async () => { button(xPanel, 'Timeline').click(); });
  await act(async () => { button(xPanel, 'Mentions').click(); });
  await settle();
  assert.match(xPanel.textContent || '', /This version cannot read this part of X/);
  assert.equal(xUnavailableAttempts, 1, 'the UI does not repeatedly invoke an operation known to be unmounted');

  await act(async () => { button(xPanel, 'Timeline').click(); });
  deferXTimeline = true;
  await act(async () => { button(xPanel, 'Load home timeline').click(); await pause(); });
  assert.ok(finishDeferredXTimeline, 'fixture has a pending X response');

  await act(async () => { xReadSwitch.click(); await pause(); });
  await settle();
  assert.equal(xReadSwitch.getAttribute('aria-checked'), 'false');
  assert.equal(xPanel.textContent?.includes('Load home timeline'), false, 'turning reads off hides the data surface');
  assert.equal(xReadsEnabled, false);
  assert.equal(xChanges,2,'revoking a read also invalidates Feed');
  const resolveLate = finishDeferredXTimeline as unknown as (response: Response) => void;
  await act(async () => { resolveLate(jsonResponse({ status: 'completed', operationId: 'x.timeline', result: {
    posts: [{ id: 'late-post', text: 'Stale private fixture post', textTruncated: false,
      url: 'https://x.com/fixture/status/1', author: { username: 'fixture' },
      hashtags: [], links: [], media: [], references: [] }], pagination: {}, warnings: [],
  } })); await pause(); });
  await settle();
  assert.equal(xPanel.textContent?.includes('Stale private fixture post'), false,
    'a late provider completion cannot restore data after the operator turns reads off');

  const readsBeforeDisconnect = xReadAttempts;
  xConnected = false;
  await act(async () => { button(xHeader, 'Refresh status').click(); await pause(); });
  await settle();
  assert.match(xPanel.textContent || '', /Connect your X account/);
  assert.equal(button(xPanel, 'Connect X').disabled, false, 'disconnected accounts expose the in-app OAuth launcher');
  assert.equal(xReadAttempts, readsBeforeDisconnect, 'a disconnected X account does not invoke the read gateway');
} finally {
  stopWatchingX();
  await act(async () => { root.unmount(); });
  dom.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
}

console.log('External Apps workspace keeps Gmail reads opt-in, X read-only, and Gmail writes approval-gated.');
