import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { RedditClient } from '../src/features/external-apps/ui/redditClient';

const dom = new JSDOM('<!doctype html><body><div id="search"></div><div id="controls"></div><div id="root"></div></body>', {
  url: 'http://localhost:3000/',
  pretendToBeVisual: true,
});
const keys = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'] as const;
const previous = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}

const [{ createRoot }, { createRedditClient }, { default: RedditWorkspace }] = await Promise.all([
  import('react-dom/client'),
  import('../src/features/external-apps/ui/redditClient'),
  import('../src/features/external-apps/ui/RedditWorkspace'),
]);

const calls: Array<{ path: string; method: string; body?: Record<string, unknown>; credentials?: RequestCredentials; cache?: RequestCache }> = [];
const operations: Array<{ operationId: string; input: Record<string, unknown> }> = [];
let settings = { readEnabled: false, profileEnabled: false, subscriptionsEnabled: false, savedEnabled: false };
const discussedPosts: string[] = [];

const rateLimit = { used: 1.5, remaining: 99.5, resetAfterSeconds: 60.25 };
const post = (overrides: Record<string, unknown> = {}) => ({
  id: 'postone', fullname: 't3_postone', title: 'A measured Reddit update',
  text: 'Plain text <script>no execution</script>', textTruncated: false, authorName: 'reader', subreddit: 'sample',
  sourceUrl: 'https://www.reddit.com/r/sample/comments/postone/', externalUrl: 'javascript:alert(1)',
  createdAt: '2026-09-27T12:00:00.000Z', score: -12, commentCount: 1,
  thumbnailUrl: 'https://images.evil.test/pixel.png', isNsfw: false, ...overrides,
});
const comment = (id: string, text: string, replies: unknown[] = []) => ({
  id, fullname: `t1_${id}`, text, textTruncated: false, authorName: 'commenter', subreddit: 'sample',
  sourceUrl: `https://www.reddit.com/r/sample/comments/postone/_/${id}/`, createdAt: '2026-09-27T12:05:00.000Z',
  score: -3, replies,
});
const listing = (items: unknown[], after?: string) => ({
  items, pagination: after ? { nextCursor: after } : {}, rateLimit,
});
const pageFor = (operationId: string) => {
  if (operationId === 'reddit.home') return listing([post()], 't3_after1');
  if (operationId === 'reddit.subreddit') return listing([post({ id: 'communitypost', fullname: 't3_communitypost' })]);
  if (operationId === 'reddit.search') return listing([post({ id: 'searchpost', fullname: 't3_searchpost', title: 'Search result with literal <b>markup</b>' })]);
  if (operationId === 'reddit.subscriptions') return listing([{ id: 'community-id', name: 'sample', title: 'Sample community', sourceUrl: 'https://www.reddit.com/r/sample/', subscribers: 321 }]);
  if (operationId === 'reddit.saved') return listing([{ kind: 'comment', comment: comment('savedcomment', 'A saved plain-text comment') }]);
  if (operationId === 'reddit.comments') return { post: null, comments: [comment('rootcomment', 'Root <img src=x onerror=alert(1)>', [comment('replycomment', 'Nested reply')])], truncated: false, rateLimit };
  throw new Error(`Unexpected Reddit operation: ${operationId}`);
};

const fetcher = async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const path = String(input);
  const method = init.method || 'GET';
  const body = init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
  calls.push({ path, method, body, credentials: init.credentials, cache: init.cache });
  if (path === '/api/integrations/reddit/status' && method === 'GET') {
    return Response.json({ connected: true, ready: true, clientConfigured: true, secretConfigured: true, userAgentConfigured: true,
      needsReauth: false, readEnabled: settings.readEnabled, username: 'reader', issues: [],
      startUrl: '/auth/reddit/start?origin=http%3A%2F%2Flocalhost%3A3000', redirectUri: 'http://localhost:3000/auth/reddit/callback' });
  }
  if (path === '/api/connectors/settings/reddit/read' && method === 'GET') return Response.json(settings);
  if (path === '/api/connectors/settings/reddit/read' && method === 'PATCH') {
    settings = { ...settings, ...body } as typeof settings;
    return Response.json(settings);
  }
  if (path === '/api/connectors/invoke' && method === 'POST') {
    const operationId = String(body?.operationId);
    const operationInput = body?.input as Record<string, unknown>;
    operations.push({ operationId, input: operationInput });
    return Response.json({ status: 'completed', operationId, result: pageFor(operationId) });
  }
  throw new Error(`Unexpected request: ${method} ${path}`);
};

const container = dom.window.document.getElementById('root');
const searchTarget = dom.window.document.getElementById('search');
const controlsTarget = dom.window.document.getElementById('controls');
assert.ok(container && searchTarget && controlsTarget);
const root = createRoot(container);
const client: RedditClient = createRedditClient(fetcher);
const settle = async () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
});
const button = (name: string, scope: ParentNode = dom.window.document) => {
  const found = [...scope.querySelectorAll('button')].find((item) => item.textContent?.trim() === name);
  assert.ok(found, `Expected button: ${name}`);
  return found;
};
const buttonByLabel = (name: string, scope: ParentNode = container) => {
  const found = scope.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
  assert.ok(found, `Expected button with aria-label: ${name}`);
  return found;
};
const setInput = (input: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
};

try {
  await act(async () => {
    root.render(<RedditWorkspace client={client} active searchTarget={searchTarget} controlsTarget={controlsTarget} onDiscussPost={(item) => discussedPosts.push(item.id)} />);
  });
  await settle();
  assert.equal(operations.length, 0, 'status and settings checks never read provider content');
  assert.equal(calls.some((call) => call.path === '/api/connectors/invoke'), false, 'mounting does not trigger background Reddit reads');
  assert.equal(calls[0]?.credentials, 'same-origin');
  assert.equal(calls[0]?.cache, 'no-store');
  assert.ok(searchTarget.querySelector('input[placeholder="Enable Reddit reads to search"]'));

  const readSwitch = controlsTarget.querySelector<HTMLButtonElement>('button[aria-label="Reddit read access"]');
  assert.ok(readSwitch);
  await act(async () => { readSwitch.click(); });
  await act(async () => { button('Confirm read access').click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  await settle();
  assert.equal(readSwitch.getAttribute('aria-checked'), 'true');
  assert.deepEqual(operations, [], 'granting reads does not itself read Reddit');
  assert.deepEqual(calls.find((call) => call.method === 'PATCH')?.body, { readEnabled: true });

  await act(async () => { button('Load feed').click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  await settle();
  assert.deepEqual(operations.map((item) => item.operationId), ['reddit.home']);
  assert.equal(operations[0]?.input.limit, 25);
  assert.ok(container.textContent?.includes('A measured Reddit update'));
  assert.ok(container.textContent?.includes('Plain text <script>no execution</script>'));
  assert.equal(container.querySelector('script'), null, 'provider text is rendered as text, not interpreted markup');
  assert.equal(container.querySelector('img[src^="https://images.evil.test"]'), null, 'unapproved image hosts are never loaded');
  assert.equal([...container.querySelectorAll('a')].some((anchor) => anchor.href.startsWith('javascript:')), false, 'unsafe outbound schemes are omitted');
  assert.equal(container.textContent?.includes('-12 points'), true, 'negative provider post scores are preserved');

  const postButton = [...container.querySelectorAll('button')].find((item) => item.textContent?.includes('A measured Reddit update'));
  assert.ok(postButton);
  await act(async () => { postButton.click(); });
  assert.deepEqual(operations.map((item) => item.operationId), ['reddit.home'], 'opening a post does not implicitly fetch comments');
  assert.deepEqual(discussedPosts, [], 'opening a Reddit post never shares it with an agent');
  await act(async () => { button('Discuss this post').click(); });
  assert.deepEqual(discussedPosts, ['postone'], 'explicit discuss action hands off only the selected post');
  await act(async () => { button('Load comments').click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  await settle();
  assert.deepEqual(operations.map((item) => item.operationId), ['reddit.home', 'reddit.comments']);
  assert.equal(operations[1]?.input.maxComments, 200);
  assert.equal(operations[1]?.input.maxDepth, 6);
  assert.ok(container.textContent?.includes('Root <img src=x onerror=alert(1)>'));
  assert.ok(container.textContent?.includes('Nested reply'));
  assert.ok(container.textContent?.includes('-3 points'), 'negative comment scores are preserved');
  assert.equal(container.querySelector('img[src="x"]'), null, 'comment markup stays plain text');

  await act(async () => { button('Back to posts').click(); });
  await act(async () => { button('Load more').click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  await settle();
  assert.deepEqual(operations.map((item) => item.operationId), ['reddit.home', 'reddit.comments', 'reddit.home']);
  assert.equal(operations[2]?.input.after, 't3_after1', 'pagination uses the provider cursor only after an explicit click');

  const communitySwitch = controlsTarget.querySelector<HTMLButtonElement>('button[aria-label="Reddit community-list reads"]');
  assert.ok(communitySwitch);
  await act(async () => { communitySwitch.click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  await settle();
  assert.equal(operations.length, 3, 'granting community-list access is not a read');
  await act(async () => { button('Communities').click(); });
  assert.equal(operations.length, 3, 'navigating to communities does not start a background read');
  await act(async () => { button('Load communities').click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  await settle();
  assert.equal(operations.at(-1)?.operationId, 'reddit.subscriptions');
  assert.ok(container.textContent?.includes('Sample community'));

  const savedSwitch = controlsTarget.querySelector<HTMLButtonElement>('button[aria-label="Reddit saved-item reads"]');
  assert.ok(savedSwitch);
  await act(async () => { savedSwitch.click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  await settle();
  await act(async () => { button('Saved').click(); });
  assert.equal(operations.at(-1)?.operationId, 'reddit.subscriptions', 'view selection alone does not read saved items');
  await act(async () => { button('Load saved items').click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  await settle();
  assert.equal(operations.at(-1)?.operationId, 'reddit.saved');
  assert.ok(container.textContent?.includes('A saved plain-text comment'));

  await act(async () => { button('Search').click(); });
  const searchInput = searchTarget.querySelector<HTMLInputElement>('input[aria-label="Search Reddit"]')
    || searchTarget.querySelector<HTMLInputElement>('input');
  assert.ok(searchInput);
  await act(async () => { setInput(searchInput, 'careful query'); });
  await act(async () => { buttonByLabel('Search Reddit', searchTarget).click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  await settle();
  assert.equal(operations.at(-1)?.operationId, 'reddit.search');
  assert.equal(operations.at(-1)?.input.query, 'careful query');
  assert.ok(container.textContent?.includes('Search result with literal <b>markup</b>'));
  assert.equal(container.querySelector('b'), null, 'search result text cannot inject markup');

  const readCalls = operations.map((item) => item.operationId);
  assert.ok(readCalls.every((id) => ['reddit.home', 'reddit.subreddit', 'reddit.search', 'reddit.comments', 'reddit.subscriptions', 'reddit.saved'].includes(id)));
  assert.equal(calls.some((call) => /evidence|save|post|comment\/create|submission/i.test(call.path) && call.path !== '/api/connectors/invoke'), false,
    'the workspace exposes no automatic evidence or write endpoint');
  const checked = await client.status();
  let completeStatus!: (result: typeof checked) => void;
  let settingsSignal: AbortSignal | undefined;
  const slow: RedditClient = {
    ...client,
    status: () => new Promise(resolve => { completeStatus = resolve; }),
    readSettings: signal => {
      settingsSignal = signal;
      return new Promise(() => {});
    },
  };
  const show = async (source: RedditClient, active = true) => {
    await act(async () => {
      root.render(<RedditWorkspace active={active} client={source} controlsTarget={controlsTarget} />);
    });
  };
  await show(slow, false);
  const start = performance.now();
  await show(slow);
  assert.match(container.textContent || '', /Checking Reddit/);
  assert.equal(container.querySelector('.reddit-list-row'), null);
  const acknowledged = performance.now();
  await act(async () => completeStatus({ ...checked, connected: false, ready: false }));
  assert.match(container.textContent || '', /Connect your Reddit account/);
  assert.ok(settingsSignal?.aborted, 'no settings wait for a disconnected account');
  console.log('Synthetic tab activation to checking, then disconnected render after status (ms)',
    (acknowledged - start).toFixed(1), (performance.now() - acknowledged).toFixed(1));

  await show({ ...slow, status: async () => checked });
  assert.match(container.textContent || '', /Checking Reddit/);
  assert.equal(container.querySelector('.reddit-provider-body'), null, 'connected alone is insufficient');
  await show(slow, false);
  assert.ok(settingsSignal?.aborted, 'hiding the tab cancels outstanding checks');
  let attempts = 0;
  await show({ ...client, readSettings: async () => {
    if (++attempts === 1) throw Error('Permissions unavailable');
    return settings;
  } });
  assert.match(container.textContent || '', /Permissions unavailable/);
  await act(async () => { button('Try again', container).click(); });
  await settle();
  assert.equal(attempts, 2);
  assert.ok(container.querySelector('.reddit-provider-body'));
  assert.deepEqual(operations.map(item => item.operationId), readCalls, 'no content read by activation or retry');

  console.log('Reddit workspace keeps content reads explicit, bounded, in-memory, and safely rendered.');
} finally {
  await act(async () => { root.unmount(); });
  for (const key of keys) {
    const descriptor = previous.get(key);
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  dom.window.close();
}
