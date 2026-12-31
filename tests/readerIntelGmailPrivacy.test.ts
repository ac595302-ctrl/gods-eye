import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { readFileSync } from 'node:fs';
import type { ReaderIntelTab } from '../src/store/useReaderIntelStore';

const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
const values = new Map<string, string>();
const storage: Storage = {
  get length() { return values.size; },
  key: (index) => [...values.keys()][index] ?? null,
  getItem: (key) => values.get(key) ?? null,
  setItem: (key, value) => { values.set(key, value); },
  removeItem: (key) => { values.delete(key); },
  clear: () => values.clear(),
};
const win = new EventTarget();
const doc = new EventTarget();
Object.defineProperty(win, 'localStorage', { value: storage });
Object.defineProperty(globalThis, 'window', { value: win, configurable: true });
Object.defineProperty(globalThis, 'document', { value: doc, configurable: true });
mock.timers.enable({ apis: ['setTimeout'] });

const articleTab = {
  id: 'article-tab', readerKey: 'article:https://example.test/story', readerKind: 'article', readerData: {},
  title: 'Article Intel', query: 'Question', sourceTitle: 'Example', status: 'completed', statusDetail: 'Ready',
  answer: 'Article answer', logs: [], sourceSnapshot: { title: 'Article' }, createdAt: 1, updatedAt: 1,
};
const privateBody = 'PRIVATE_GMAIL_BODY_MUST_NOT_SURVIVE_READER_INTEL_PERSISTENCE';
const legacyGmailTab = {
  ...articleTab,
  id: 'gmail-tab', readerKey: 'gmail:old-account:old-generation:message-1', readerKind: 'gmail',
  readerData: { body: privateBody }, sourceSnapshot: { title: 'Private mail', content: privateBody },
  answer: privateBody,
};
values.set('reader-intel-store', JSON.stringify({
  state: {
    tabs: [articleTab, legacyGmailTab],
    activeTabByReader: { [articleTab.readerKey]: articleTab.id, [legacyGmailTab.readerKey]: legacyGmailTab.id },
  },
  version: 1,
}));

try {
  const { useReaderIntelStore } = await import('../src/store/useReaderIntelStore');
  await useReaderIntelStore.persist.rehydrate();
  assert.deepEqual(useReaderIntelStore.getState().tabs.map((tab) => tab.id), ['article-tab'],
    'legacy Gmail result/body is discarded during the v1-to-v2 migration');
  win.dispatchEvent(new Event('pagehide'));
  const migrated = values.get('reader-intel-store')!;
  assert.equal(JSON.parse(migrated).version, 2);
  assert.equal(migrated.includes(privateBody), false, 'migrated durable storage contains no old Gmail body or answer');

  const accountA = { accountId: 'a@example.test', generation: '41' };
  const accountB = { accountId: 'b@example.test', generation: '42' };
  const state = useReaderIntelStore.getState();
  state.setGmailConnectionIdentity(accountA);
  state.upsertTab({
    ...legacyGmailTab,
    readerKey: 'gmail:a@example.test:41:message-1',
    gmailIdentity: accountA,
    readerData: { body: privateBody },
    sourceSnapshot: { title: 'Private mail', content: privateBody },
    answer: privateBody,
  } as ReaderIntelTab);
  assert.equal(useReaderIntelStore.getState().isCurrentGmailIdentity(accountA), true);
  state.setGmailConnectionIdentity(accountB);
  assert.equal(useReaderIntelStore.getState().isCurrentGmailIdentity(accountA), false,
    'reconnect generation change invalidates the old Reader Intel identity');
  assert.ok(useReaderIntelStore.getState().tabs.every((tab) => tab.readerKind !== 'gmail'),
    'reconnect clears the prior account/generation Gmail results from memory');
  assert.ok(useReaderIntelStore.getState().tabs.some((tab) => tab.readerKind === 'article'),
    'article Reader Intel remains intact across Gmail reconnect cleanup');
  win.dispatchEvent(new Event('pagehide'));
  const afterGmailUpdate = values.get('reader-intel-store')!;
  assert.equal(afterGmailUpdate.includes(privateBody), false, 'Gmail Intel is never serialized even when present in runtime state');
  assert.ok(JSON.parse(afterGmailUpdate).state.tabs.every((tab: { readerKind: string }) => tab.readerKind === 'article'));

  const service = readFileSync(new URL('../src/features/article-reader/runtime/readerIntelService.ts', import.meta.url), 'utf8');
  // 18 Dec 2026: the article-only 'reader-intel' write was dead (the bridge never calls onComplete) and was removed;
  // article answers are kept by Intel Search with the canonical article as parent. No Reader Intel result, Gmail least
  // of all, enters app data from this service.
  assert.doesNotMatch(service, /addAppData\(/,
    'no Reader Intel result enters app data / World Memory ingress from the Reader Intel service');
  assert.match(service, /isServerGmailIdentityCurrent\(identity\)/,
    'Gmail completion rechecks the current server account and generation before applying results');
  assert.match(service, /connectorReadEnabled === true/,
    'Gmail completion fails closed if mailbox reads have been disabled');
  const modal = readFileSync(new URL('../src/components/modals/GmailReaderModal.tsx', import.meta.url), 'utf8');
  assert.match(modal, /const verifiedArticle = readerIdentity && loadedMessageId === messageId \? article : null/,
    'the reader only renders content from a fresh message response bound to the open item');
  assert.doesNotMatch(modal, /buildEmailDocument\(articleFromModalData\(modalData\)\)/,
    'stored window packets cannot serve as a fallback Gmail body after reconnect or read revocation');
  assert.match(modal, /if \(!messageId\) throw new Error/,
    'items without a verifiable provider message ID fail closed');
  assert.match(modal, /if \(!await isServerGmailReaderIdentityCurrent\(identity\)\)/,
    'explicit Gmail analysis rechecks the current server account and read policy');
} finally {
  mock.timers.reset();
  if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
  else Reflect.deleteProperty(globalThis, 'window');
  if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument);
  else Reflect.deleteProperty(globalThis, 'document');
}

console.log('Gmail Reader Intel is local-only, reconnect-bound, stale-safe, and excluded from persistence; article behavior remains.');
