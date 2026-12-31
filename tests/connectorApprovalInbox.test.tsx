import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import ConnectorApprovalInbox from '../src/components/connectors/ConnectorApprovalInbox';

const approvalId = 'approval_12345678-1234-1234-1234-123456789abc';
const digest = 'a'.repeat(64);
const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', {
  url: 'http://localhost:3000/', pretendToBeVisual: true,
});
const keys = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'] as const;
const previous = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries({
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
})) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });

const calls: Array<{ url: string; init?: RequestInit }> = [];
const appApprovalId = 'approval_87654321-4321-4321-4321-cba987654321';
const appDetail = {
  id: appApprovalId, operationId: 'godseye.reports.draft', summary: 'Propose a Report Studio draft for operator approval', status: 'pending',
  preview: { connectorId: 'godseye', providerAccount: 'gods-eye-local', action: { kind: 'report-draft', title: 'Synthetic harbour brief', question: 'What changed?',
    body: 'Synthetic draft line one.\nSynthetic draft line two, written in full.', sources: ['Synthetic record A'], destination: 'Report Studio, saved to Unified Memory' } },
  previewDigest: digest, expiresAt: '2030-09-23T20:00:00.000Z', edited: false, payloadPurged: false,
};
let fixtureAttachments: unknown[] = [];
let fixtureAttachmentBytes = Buffer.alloc(0);
Object.defineProperty(globalThis, 'fetch', {
  configurable: true, writable: true,
  value: async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/connectors/settings/gmail') {
      return new Response(JSON.stringify({ sendEnabled: true, draftEnabled: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    calls.push({ url, init });
    if (url.includes('/attachments/')) {
      const filename = (fixtureAttachments[0] as { filename: string }).filename;
      const sha256 = (fixtureAttachments[0] as { sha256: string }).sha256;
      return new Response(fixtureAttachmentBytes, { status: 200, headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Connector-Attachment-Filename': Buffer.from(filename, 'utf8').toString('base64url'),
        'X-Connector-Attachment-Size': String(fixtureAttachmentBytes.length),
        'X-Connector-Attachment-SHA256': sha256,
      } });
    }
    const body = url.endsWith('/decide')
      ? { status: 'approved', approvalId, edited: false }
      : url.endsWith(`/${appApprovalId}`) ? appDetail
      : url.endsWith(`/${approvalId}`)
        ? {
          id: approvalId, operationId: 'gmail.send', summary: 'Send Gmail message', status: 'pending',
          preview: {
            connectorId: 'gmail', providerAccount: 'owner@example.test',
            action: {
              kind: 'send', recipients: { to: ['recipient@example.test'], cc: [], bcc: [] },
              subject: 'Review me', text: 'Plain body', html: '<script>unsafe-marker</script>', attachments: fixtureAttachments,
            },
          },
          previewDigest: digest, expiresAt: '2030-09-23T20:00:00.000Z', edited: false, payloadPurged: false,
        }
        : {
          items: [{ id: approvalId, connectorId: 'gmail', operationId: 'gmail.send', summary: 'Send Gmail message',
            createdAt: '2030-09-23T19:00:00.000Z', expiresAt: '2030-09-23T20:00:00.000Z', edited: false },
          { id: appApprovalId, connectorId: 'godseye', operationId: 'godseye.reports.draft', summary: 'Propose a Report Studio draft for operator approval',
            createdAt: '2030-09-23T19:00:00.000Z', expiresAt: '2030-09-23T20:00:00.000Z', edited: false }],
          nextCursor: null, total: 2,
        };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  },
});

const container = dom.window.document.getElementById('root');
assert.ok(container);
const root = createRoot(container);
const flush = async () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

try {
  await act(async () => { root.render(React.createElement(ConnectorApprovalInbox, { isOpen: true, onClose: () => undefined })); });
  await flush();
  assert.equal(calls.length, 1, 'opening the inbox fetches only bounded summaries');
  const summary = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Send Gmail message'));
  assert.ok(summary);
  await act(async () => { summary.click(); });
  await flush();
  assert.equal(calls.length, 2, 'detail is fetched only after explicit selection');
  assert.match(container.textContent || '', /Review me/);
  assert.match(container.textContent || '', /unsafe-marker/);
  assert.equal(container.querySelector('script'), null, 'Gmail HTML is displayed only as inert text');

  const approve = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Approve exact preview'));
  assert.ok(approve);
  assert.equal(approve.disabled, true, 'approval is never preconfirmed');
  const confirmation = [...container.querySelectorAll('input[type="checkbox"]')].find((input) =>
    input.parentElement?.textContent?.includes('I have reviewed')) as HTMLInputElement | undefined;
  assert.ok(confirmation);
  await act(async () => { confirmation.click(); });
  assert.equal(approve.disabled, false, 'explicit review enables approval for the current digest');
  await act(async () => { approve.click(); });
  await flush();
  const decision = calls.find((call) => call.url.endsWith('/decide'));
  assert.ok(decision);
  assert.deepEqual(JSON.parse(String(decision.init?.body)), { decision: 'approve', previewDigest: digest });

  fixtureAttachmentBytes = Buffer.from('attachment fixture bytes');
  const attachmentSha256 = crypto.createHash('sha256').update(fixtureAttachmentBytes).digest('hex');
  fixtureAttachments = [{ filename: 'opaque.bin', contentType: 'application/octet-stream', sizeBytes: fixtureAttachmentBytes.length, sha256: attachmentSha256 }];
  const secondSummary = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Send Gmail message'));
  assert.ok(secondSummary);
  await act(async () => { secondSummary.click(); });
  await flush();
  assert.match(container.textContent || '', /12 MiB total JSON request/);
  assert.match(container.textContent || '', /opaque\.bin/);
  const blockedApprove = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Approve exact preview'));
  assert.ok(blockedApprove);
  assert.equal(blockedApprove.disabled, true, 'approval is disabled until attachment bytes are fetched and reviewed');
  const blockedConfirmation = [...container.querySelectorAll('input[type="checkbox"]')].find((input) =>
    input.parentElement?.textContent?.includes('I reviewed the recipients')) as HTMLInputElement | undefined;
  assert.ok(blockedConfirmation);
  assert.equal(blockedConfirmation.disabled, true);
  const attachmentConfirmation = [...container.querySelectorAll('input[type="checkbox"]')].find((input) =>
    input.parentElement?.textContent?.includes('I inspected and reviewed this exact attachment')) as HTMLInputElement | undefined;
  assert.ok(attachmentConfirmation);
  assert.equal(attachmentConfirmation.disabled, true, 'per-file acknowledgement is disabled until bytes verify');
  const inspectButton = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Fetch attachment for inspection'));
  assert.ok(inspectButton);
  await act(async () => { inspectButton.click(); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  assert.ok(container.querySelector('a[download="opaque.bin"]'), 'verified file has a safe download link');
  assert.equal(attachmentConfirmation.disabled, false);
  assert.equal(blockedApprove.disabled, true, 'download verification alone is not explicit review');
  await act(async () => { attachmentConfirmation.click(); });
  assert.equal(blockedConfirmation.disabled, false);
  await act(async () => { blockedConfirmation.click(); });
  assert.equal(blockedApprove.disabled, false, 'each attachment plus the digest confirmation enables approval');
  await act(async () => { blockedApprove.click(); });
  await flush();
  const decisions = calls.filter((call) => call.url.endsWith('/decide'));
  assert.equal(decisions.length, 2);
  assert.deepEqual(JSON.parse(String(decisions[1]?.init?.body)), {
    decision: 'approve', previewDigest: digest, reviewedAttachments: [{ index: 0, sha256: attachmentSha256 }],
  });

  // A God's Eye connector proposal: a readable preview with the whole draft, and approval after explicit review.
  appDetail.preview.action.kind = 'unknown-kind';
  const appSummary = () => [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Propose a Report Studio draft'));
  await act(async () => { appSummary()!.click(); });
  await flush();
  assert.match(container.textContent || '', /cannot be fully reviewed here/, 'an unrecognised preview cannot be approved');
  appDetail.preview.action.kind = 'report-draft';
  await act(async () => { root.render(React.createElement(ConnectorApprovalInbox, { isOpen: false, onClose: () => undefined })); });
  await act(async () => { root.render(React.createElement(ConnectorApprovalInbox, { isOpen: true, onClose: () => undefined })); });
  await flush();
  await act(async () => { appSummary()!.click(); });
  await flush();
  const text = container.textContent || '';
  assert.match(text, /Report Studio draft/);
  assert.match(text, /Synthetic draft line two, written in full\./, 'the whole draft is shown');
  assert.match(text, /Synthetic record A/);
  assert.doesNotMatch(text, /Action preview · plain text/);
  const appConfirm = [...container.querySelectorAll('input[type="checkbox"]')].find((input) => input.parentElement?.textContent?.includes('this proposal exactly as shown')) as HTMLInputElement | undefined;
  assert.ok(appConfirm);
  const appApprove = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Approve exact preview'))!;
  assert.equal(appApprove.disabled, true);
  await act(async () => { appConfirm.click(); });
  assert.equal(appApprove.disabled, false, 'explicit review enables approval of the proposal');
  await act(async () => { appApprove.click(); });
  await flush();
  assert.ok(calls.some((call) => call.url.endsWith(`/${appApprovalId}/decide`)), 'the decision goes to the proposal');
} finally {
  await act(async () => { root.unmount(); });
  dom.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
}

console.log('Connector approval inbox requires explicit review, renders Gmail HTML as inert text and shows God\'s Eye proposals readably.');
