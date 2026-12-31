import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import ConnectorApprovalAccess, { preloadConnectorApprovals, useConnectorApprovalAccess } from '../src/components/layout/ConnectorApprovalAccess';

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

let approvalResponseMode: 'empty' | 'disconnected' = 'empty';
let settingResponseMode: 'ready' | 'disconnected' = 'ready';
let sendApprovalEnabled = true;
let draftApprovalEnabled = true;
const approvalRequests: string[] = [];
const settingRequests: Array<{ method: string; body?: string }> = [];
Object.defineProperty(globalThis, 'fetch', {
  configurable: true,
  writable: true,
  value: async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/connectors/settings/gmail') {
      const method = init?.method || 'GET';
      settingRequests.push({ method, body: typeof init?.body === 'string' ? init.body : undefined });
      if (method === 'PATCH') {
        sendApprovalEnabled = Boolean(JSON.parse(String(init.body)).enabled);
        draftApprovalEnabled = sendApprovalEnabled;
      }
      if (settingResponseMode === 'disconnected') {
        return new Response(JSON.stringify({ error: 'Gmail approval settings are unavailable because the connector service is disconnected.' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ sendEnabled: sendApprovalEnabled, draftEnabled: draftApprovalEnabled }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    approvalRequests.push(url);
    if (approvalResponseMode === 'disconnected') {
      return new Response(JSON.stringify({ error: 'Approvals are unavailable because no provider connection is configured.' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ items: [], nextCursor: null, total: 0 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  },
});

const appSource = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
assert.match(appSource, /<ConnectorApprovalAccess>/, 'the approval dialog provider is mounted at app level');
const shortcutsSource = fs.readFileSync(path.resolve('src/components/layout/ShortcutsPopup.tsx'), 'utf8');
assert.match(shortcutsSource, /connectorApprovals\.open\(\)/, 'the sidebar plus menu opens the shared dialog');

const container = dom.window.document.getElementById('root');
assert.ok(container);
const root = createRoot(container);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const settle = async () => act(async () => { await pause(0); await Promise.resolve(); await Promise.resolve(); });

try {
  function MenuAction() {
    const approvals = useConnectorApprovalAccess();
    return React.createElement('button', { type: 'button', 'aria-label': 'Open connector approvals', onClick: approvals.open }, 'Connector approvals');
  }
  await act(async () => { root.render(React.createElement(ConnectorApprovalAccess, null, React.createElement(MenuAction))); });
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Open connector approvals"]');
  assert.ok(trigger, 'the sidebar action can open the app-wide dialog');
  assert.equal(container.querySelector('.fixed.bottom-4.right-4'), null, 'there is no floating launcher');
  assert.equal(approvalRequests.length + settingRequests.length, 0, 'no approval request or settings read starts while the inbox is closed');
  await pause(40);
  assert.equal(approvalRequests.length + settingRequests.length, 0, 'leaving the inbox closed does not start background polling');
  preloadConnectorApprovals();
  await pause(40);
  assert.equal(approvalRequests.length + settingRequests.length, 0, 'fetching the inbox code ahead reads nothing');

  await act(async () => { trigger.click(); await pause(20); });
  await settle();
  assert.ok(container.querySelector('[role="dialog"]'));
  assert.equal(approvalRequests.length, 1, 'opening the dialog loads one bounded inbox page');
  assert.deepEqual(settingRequests.map(({ method }) => method), ['GET'], 'opening reads the current setting without changing it');
  const approvalOn = [...container.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
    .find((input) => input.value === 'on');
  const approvalOff = [...container.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
    .find((input) => input.value === 'off');
  assert.ok(approvalOn && approvalOff, 'the current Gmail approval setting has accessible On and Off choices');
  assert.equal(approvalOn.checked, true, 'the displayed state comes from the route response');
  assert.equal(approvalOff.checked, false);
  assert.equal(settingRequests.some(({ method }) => method === 'PATCH'), false, 'opening never changes the setting');
  await act(async () => { approvalOff.click(); await pause(0); });
  await settle();
  assert.deepEqual(JSON.parse(settingRequests.find(({ method }) => method === 'PATCH')?.body || '{}'), { enabled: false },
    'PATCH is sent only after the operator explicitly switches approvals off');
  assert.equal(approvalOn.checked, false);
  assert.equal(approvalOff.checked, true);
  const dialog = container.querySelector('[role="dialog"][aria-modal="true"]');
  assert.ok(dialog, 'the inbox is exposed as a modal dialog');
  assert.ok(dialog.getAttribute('aria-labelledby'));
  assert.match(dialog.textContent || '', /No pending connector approvals\./, 'an empty inbox is shown as a normal state');

  const close = dialog.querySelector<HTMLButtonElement>('button[aria-label="Close connector approvals"]');
  assert.ok(close);
  await act(async () => { close.click(); });
  await settle();
  assert.equal(container.querySelector('[role="dialog"]'), null);
  await pause(40);
  assert.equal(approvalRequests.length, 1, 'closing the dialog stops further inbox requests');
  assert.equal(settingRequests.length, 2, 'closing the dialog stops further settings reads');
  await pause(40);
  assert.equal(approvalRequests.length + settingRequests.length, 3, 'neither inbox nor settings polls while closed');

  approvalResponseMode = 'disconnected';
  settingResponseMode = 'disconnected';
  sendApprovalEnabled = true;
  draftApprovalEnabled = false;
  await act(async () => { trigger.click(); await pause(20); });
  await settle();
  assert.equal(approvalRequests.length, 2, 'reopening performs a fresh request rather than polling while closed');
  const error = [...container.querySelectorAll('[role="alert"]')].find((element) => element.textContent?.includes('no provider connection'));
  assert.ok(error, 'connection failures are announced accessibly');
  assert.match(error.textContent || '', /no provider connection is configured/i);
  assert.ok([...container.querySelectorAll('button')].some((button) => button.textContent?.includes('Retry inbox')),
    'connection failures offer an explicit retry');
  assert.ok([...container.querySelectorAll('[role="alert"]')].some((element) => element.textContent?.includes('Gmail approval settings are unavailable')),
    'a disconnected settings route reports that the current setting is unknown');
  const retrySetting = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('Retry setting'));
  assert.ok(retrySetting, 'a failed settings read can be retried explicitly');
  settingResponseMode = 'ready';
  await act(async () => { retrySetting.click(); await pause(0); });
  await settle();
  const restoredRadios = [...container.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
  assert.equal(restoredRadios.some((input) => input.checked), false, 'mixed capability states are not mislabeled as On or Off');
  assert.match(container.textContent || '', /Mixed · send On \/ draft Off/, 'the current per-capability values are shown clearly');

  const reopenedDialog = container.querySelector('[role="dialog"]');
  assert.ok(reopenedDialog);
  await act(async () => {
    reopenedDialog.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  await settle();
  assert.equal(container.querySelector('[role="dialog"]'), null, 'Escape closes the accessible dialog');
} finally {
  await act(async () => { root.unmount(); });
  dom.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
}

console.log('App-wide connector approval access stays idle while closed and handles disconnected service responses.');
