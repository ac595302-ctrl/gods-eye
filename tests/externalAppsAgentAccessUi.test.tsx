import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { AgentKeySummary, ConnectorAgentGrant, ConnectorAgentGrantDeleteInput, ConnectorAgentGrantInput } from '../src/features/external-apps/ui/client';

const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', {
  url: 'http://localhost:3000/',
  pretendToBeVisual: true,
});
const keys = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
const previous = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries({
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
})) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });

const copied: string[] = [];
Object.defineProperty(dom.window.navigator, 'clipboard', {
  configurable: true,
  value: { writeText: async (value: string) => { copied.push(value); } },
});

const [{ createRoot }, { default: AgentAccessPanel }] = await Promise.all([
  import('react-dom/client'),
  import('../src/features/external-apps/ui/AgentAccessPanel'),
]);

const initialKey: AgentKeySummary = {
  id: 'a'.repeat(32), grantScope: 'agent:research', label: 'Research agent',
  createdAt: '2026-09-25T12:00:00.000Z', revokedAt: null,
};
const oneTimeCredential = `gek_v1.${'c'.repeat(32)}.${'d'.repeat(43)}`;
let listedKeys = [initialKey];
let currentGrants: ConnectorAgentGrant[] = [{
  grantScope: initialKey.grantScope, connectorId: 'gmail', capabilityId: 'gmail.read',
  constraints: { allowedLabelIds: ['Label_news'] },
}];
const grantWrites: ConnectorAgentGrantInput[] = [];
const grantDeletes: ConnectorAgentGrantDeleteInput[] = [];
const apiCalls: string[] = [];

const client = {
  async listAgentKeys() { apiCalls.push('list-keys'); return listedKeys; },
  async createAgentKey(input: { grantScope: string; label: string }) {
    apiCalls.push('create-key');
    const created = { ...initialKey, id: 'b'.repeat(32), grantScope: input.grantScope, label: input.label };
    listedKeys = [...listedKeys, created];
    return { credential: oneTimeCredential, key: created };
  },
  async revokeAgentKey(id: string) {
    apiCalls.push('revoke-key');
    listedKeys = listedKeys.map((key) => key.id === id ? { ...key, revokedAt: '2026-09-25T13:00:00.000Z' } : key);
  },
  async listAgentGrants(scope: string) {
    apiCalls.push(`list-grants:${scope}`);
    return currentGrants.filter((grant) => grant.grantScope === scope);
  },
  async putAgentGrant(input: ConnectorAgentGrantInput) {
    apiCalls.push('put-grant');
    grantWrites.push(input);
    currentGrants = [...currentGrants.filter((grant) => grant.connectorId !== input.connectorId || grant.capabilityId !== input.capabilityId), input];
  },
  async deleteAgentGrant(input: ConnectorAgentGrantDeleteInput) {
    apiCalls.push('delete-grant');
    grantDeletes.push(input);
    currentGrants = currentGrants.filter((grant) => grant.connectorId !== input.connectorId || grant.capabilityId !== input.capabilityId);
  },
};

const container = dom.window.document.getElementById('root');
assert.ok(container);
const root = createRoot(container);
const pause = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const settle = async () => act(async () => { await pause(); await Promise.resolve(); });

function button(container: HTMLElement, label: string) {
  const found = [...container.querySelectorAll('button')].find((element) => element.textContent?.trim() === label || element.textContent?.includes(label));
  assert.ok(found, `Expected button “${label}”.`);
  return found as HTMLButtonElement;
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

function capabilityCard(capabilityId: string) {
  const card = [...container.querySelectorAll('article')].find((element) => element.textContent?.includes(capabilityId));
  assert.ok(card, `Expected capability card ${capabilityId}.`);
  return card as HTMLElement;
}

const capturedLogs: string[] = [];
const originalConsole = {
  log: console.log,
  info: console.info,
  warn: console.warn,
  error: console.error,
};
console.log = (...args: unknown[]) => { capturedLogs.push(args.map(String).join(' ')); };
console.info = (...args: unknown[]) => { capturedLogs.push(args.map(String).join(' ')); };
console.warn = (...args: unknown[]) => { capturedLogs.push(args.map(String).join(' ')); };
console.error = (...args: unknown[]) => { capturedLogs.push(args.map(String).join(' ')); };

try {
  await act(async () => { root.render(React.createElement(AgentAccessPanel, { client })); });
  await settle();
  assert.ok(container.textContent?.includes('Research agent'));
  assert.equal(container.textContent?.includes(oneTimeCredential), false, 'key-list responses never reveal credentials');
  assert.equal(apiCalls.includes('put-grant'), false, 'loading a scope is read-only and leaves grants default-deny');

  await act(async () => { button(container, 'Manage grants').click(); await pause(); });
  await settle();
  assert.ok(capabilityCard('gmail.read').textContent?.includes('Granted'));
  assert.ok(capabilityCard('x.read').textContent?.includes('Default deny'));
  assert.equal(container.querySelectorAll('[role="switch"]').length, 0, 'agent grants do not expose provider capability switches');
  assert.equal(apiCalls.some((call) => call.includes('provider-setting')), false);

  await act(async () => { button(capabilityCard('gmail.read'), 'Revoke grant').click(); });
  await act(async () => { button(capabilityCard('gmail.read'), 'Confirm removal').click(); await pause(); });
  await settle();
  assert.deepEqual(grantDeletes[0], {
    grantScope: 'agent:research', connectorId: 'gmail', capabilityId: 'gmail.read',
  });
  assert.ok(capabilityCard('gmail.read').textContent?.includes('Default deny'));

  const labelIds = capabilityCard('gmail.read').querySelector('textarea');
  assert.ok(labelIds);
  setControlValue(labelIds, Array.from({ length: 17 }, (_, index) => `Label_${index}`).join(', '));
  await act(async () => { button(capabilityCard('gmail.read'), 'Grant capability').click(); });
  await settle();
  assert.equal(grantWrites.length, 0, 'the editor enforces the server grant bound of sixteen Gmail labels');
  assert.match(container.textContent || '', /1–16 distinct/);
  setControlValue(labelIds, 'Label_alpha, Label_beta');
  await act(async () => { button(capabilityCard('gmail.read'), 'Grant capability').click(); await pause(); });
  await settle();
  assert.deepEqual(grantWrites[0], {
    grantScope: 'agent:research', connectorId: 'gmail', capabilityId: 'gmail.read',
    constraints: { allowedLabelIds: ['Label_alpha', 'Label_beta'] },
  }, 'Gmail agent reads require an explicit approved-label constraint');
  assert.ok(capabilityCard('gmail.read').textContent?.includes('Granted'));

  await act(async () => { button(capabilityCard('x.read'), 'Grant capability').click(); await pause(); });
  await settle();
  assert.deepEqual(grantWrites[1], {
    grantScope: 'agent:research', connectorId: 'x', capabilityId: 'x.read', constraints: {},
  });
  assert.ok(capabilityCard('x.read').textContent?.includes('Granted'));

  const labels = [...container.querySelectorAll('label')];
  const newScope = labels.find((element) => element.textContent?.trim() === 'Grant scope')?.querySelector('input');
  const newLabel = labels.find((element) => element.textContent?.trim() === 'Key label')?.querySelector('input');
  assert.ok(newScope && newLabel);
  setControlValue(newScope, 'agent:service');
  setControlValue(newLabel, 'Service runner');
  await act(async () => { button(container, 'Create key').click(); await pause(); });
  await settle();
  const credentialField = container.querySelector<HTMLInputElement>('[aria-label="One-time agent credential"]');
  assert.ok(credentialField);
  assert.equal(credentialField.value, oneTimeCredential);
  assert.equal(container.querySelector('[role="alertdialog"]'), null, 'the credential notice is not falsely exposed as a modal');
  assert.equal(button(container, 'Create key').disabled, true, 'a second key cannot overwrite an uncollected credential');
  const createCountBeforeSecondSubmit = apiCalls.filter((call) => call === 'create-key').length;
  const createForm = button(container, 'Create key').closest('form');
  assert.ok(createForm);
  await act(async () => { createForm.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })); await pause(); });
  await settle();
  assert.equal(apiCalls.filter((call) => call === 'create-key').length, createCountBeforeSecondSubmit);
  assert.equal(container.querySelector<HTMLInputElement>('[aria-label="One-time agent credential"]')?.value, oneTimeCredential);
  assert.match(container.textContent || '', /shown once|not be stored|never paste/i);
  assert.equal(dom.window.localStorage.length, 0, 'the credential is not persisted in browser storage');

  await act(async () => { button(container, 'Copy credential').click(); await pause(); });
  await settle();
  assert.deepEqual(copied, [oneTimeCredential]);
  assert.ok(container.textContent?.includes('Copied. Store it in an approved secret manager.'));
  assert.equal(capturedLogs.some((line) => line.includes(oneTimeCredential)), false, 'the credential is never logged');

  await act(async () => { button(container, 'Close and clear credential').click(); });
  await settle();
  assert.equal(container.textContent?.includes(oneTimeCredential), false, 'closing clears the only rendered one-time credential');
  assert.equal(dom.window.localStorage.length, 0);
} finally {
  await act(async () => { root.unmount(); });
  console.log = originalConsole.log;
  console.info = originalConsole.info;
  console.warn = originalConsole.warn;
  console.error = originalConsole.error;
  dom.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
}

console.log('Agent access UI keeps grants explicit and one-time credentials transient, copyable, and unlogged.');
