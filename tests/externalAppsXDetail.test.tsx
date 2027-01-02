import { registerHooks } from 'node:module';
registerHooks({ load(url, context, next) { return url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context); } });
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
const {default: XWorkspace} = await import('../src/features/external-apps/ui/XWorkspace');
import type { ExternalAppsClient, XPost } from '../src/features/external-apps/ui/client';

const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost:3000/', pretendToBeVisual: true });
const keys = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
const previous = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

const posts: XPost[] = [
  { id: '123456789', text: 'Shipping update', textTruncated: false, url: 'https://x.com/fixture/status/123456789', author: { name: 'Maritime Desk', username: 'maritime' },
    hashtags: ['shipping'], links: [], references: [], media: [{ type: 'photo', url: 'https://pbs.twimg.com/media/safe.jpg', altText: 'Ship at sea' }] },
  { id: '987654321', text: 'Second report', textTruncated: false, url: 'https://x.com/fixture/status/987654321', author: { username: 'reporter' },
    hashtags: [], links: [], references: [], media: [{ type: 'photo', url: 'https://tracker.example.test/secret.png', altText: 'Blocked remote image' }] },
];
let timelineReads = 0;
let evidenceReads = 0;
let evidenceSaves = 0;
const discussedPosts: string[] = [];
const client = {
  xStatus: async () => ({ connected: true, readRevision: 'b'.repeat(64), username: 'fixture' }),
  xReadSettings: async () => ({ readEnabled: true, followingEnabled: true, readRevision: 'b'.repeat(64) }),
  xTimeline: async () => { timelineReads += 1; return { posts, pagination: {}, warnings: [] }; },
  previewXEvidence: async (postId: string, _signal: AbortSignal, revision: string) => {
    assert.equal(revision, 'b'.repeat(64));
    evidenceReads += 1;
    assert.equal(postId, posts[0].id);
    return { previewToken: 'fixture-sealed-preview', preview: { connectorId: 'x', remoteId: postId,
      selectedText: posts[0].text, previewDigest: 'a'.repeat(64) } };
  },
  saveXEvidence: async (token: string, digest: string, _signal: AbortSignal, revision: string) => {
    assert.equal(revision, 'b'.repeat(64));
    assert.equal(token, 'fixture-sealed-preview');
    assert.equal(digest, 'a'.repeat(64));
    evidenceSaves += 1;
    return { state: 'created', sourceId: 'fixture-source', automaticReaderIntelProjection: false,
      canonicalObjectsCreated: 0, canonicalRelationsCreated: 0 };
  },
} as unknown as ExternalAppsClient;

const container = dom.window.document.getElementById('root');
assert.ok(container);
const root = createRoot(container);
const settle = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); await Promise.resolve(); });

try {
  await act(async () => { root.render(<XWorkspace client={client} active gatewayMounted onDiscussPost={(post) => discussedPosts.push(post.id)} />); });
  await settle();
  const tools = container.querySelector<HTMLButtonElement>('button[aria-expanded="false"]');
  assert.equal(tools?.textContent, 'Account tools');
  assert.doesNotMatch(container.textContent || '', /Load home timeline/);
  await act(async () => { tools!.click(); });
  assert.equal(timelineReads, 0, 'mount and status checks do not load provider posts');
  const load = [...container.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Load home timeline'));
  assert.ok(load);
  await act(async () => { load.click(); });
  await settle();
  assert.equal(timelineReads, 1);
  const detail = container.querySelector<HTMLElement>('aside[aria-label="Selected X post details"]');
  assert.ok(detail);
  assert.match(detail.textContent || '', /Shipping update/);
  assert.match(detail.textContent || '', /Public X source · provider view/i);
  assert.match(detail.textContent || '', /separate server read verifies the post/i);
  assert.equal(evidenceReads, 0, 'opening a post never saves or re-fetches it automatically');
  assert.deepEqual(discussedPosts, [], 'opening a post never shares it with an agent');
  const discuss = [...detail.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Discuss this post'));
  assert.ok(discuss);
  await act(async () => { discuss.click(); });
  assert.deepEqual(discussedPosts, [posts[0].id], 'explicit discuss action hands off only the selected post');
  assert.equal(detail.querySelector('img')?.getAttribute('src'), 'https://pbs.twimg.com/media/safe.jpg');
  assert.equal(detail.querySelector('img')?.getAttribute('referrerpolicy'), 'no-referrer');
  const review = [...detail.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Review save as evidence'));
  assert.ok(review);
  await act(async () => { review.click(); });
  await settle();
  assert.equal(evidenceReads, 1);
  assert.equal(evidenceSaves, 0);
  assert.match(detail.textContent || '', /Verified preview/);
  const confirm = [...detail.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('Confirm save'));
  assert.ok(confirm);
  await act(async () => { confirm.click(); });
  await settle();
  assert.equal(evidenceSaves, 1);
  assert.match(detail.textContent || '', /not added to the Neural Map on its own/);
  const second = [...container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find((button) => button.textContent?.includes('Second report'));
  assert.ok(second);
  await act(async () => { second.click(); });
  assert.match(detail.textContent || '', /Second report/);
  assert.equal(detail.querySelector('img'), null, 'untrusted media hosts are not rendered');
  assert.doesNotMatch(detail.textContent || '', /Shipping update/, 'switching posts discards the old review');
} finally {
  await act(async () => { root.unmount(); });
  dom.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
}

console.log('X detail stays read-only until explicit provider-backed preview and save; unsafe media is rejected.');
