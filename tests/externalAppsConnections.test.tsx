import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { ConnectionsClient, ConnectionsHealth } from '../src/features/external-apps/ui/connectionClient';
import type { RedditStatus } from '../src/features/external-apps/ui/redditClient';

const dom = new JSDOM('<!doctype html><body><button id="settings-opener">Settings</button><div id="root"></div></body>', {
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

const [{ createRoot }, { createConnectionsClient, oauthStartUrl, redditOAuthStartUrl }, { useAccountSignIn, ConnectionLauncher }] = await Promise.all([
  import('react-dom/client'),
  import('../src/features/external-apps/ui/connectionClient'),
  import('../src/features/external-apps/ui/ConnectionsPanel'),
]);

const makeProvider = (provider: 'gmail' | 'x', values: Partial<Record<string, unknown>> = {}) => ({
  connected: false,
  accountEmail: null,
  username: null,
  accountId: null,
  expiresAt: null,
  refreshAvailable: false,
  scope: null,
  redirectUri: `http://localhost:3000/auth/${provider === 'gmail' ? 'google' : 'x'}/callback`,
  clientConfigured: true,
  secretConfigured: provider === 'gmail',
  ...(provider === 'x' ? { bearerConfigured: false } : {}),
  needsReauth: false,
  readEnabled: false,
  ready: true,
  issues: [],
  startUrl: `/auth/${provider === 'gmail' ? 'google' : 'x'}/start?origin=http%3A%2F%2Flocalhost%3A3000`,
  ...values,
});

let health: ConnectionsHealth = {
  google: makeProvider('gmail') as unknown as ConnectionsHealth['google'],
  x: makeProvider('x', { secretConfigured: false }) as unknown as ConnectionsHealth['x'],
};
let redditStatus: RedditStatus = {
  connected: false, ready: true, clientConfigured: true, secretConfigured: true, userAgentConfigured: true,
  needsReauth: false, readEnabled: false, issues: [],
  startUrl: '/auth/reddit/start?origin=http%3A%2F%2Flocalhost%3A3000',
  redirectUri: 'http://localhost:3000/auth/reddit/callback',
};
const calls: Array<{ path: string; method: string; credentials?: RequestCredentials; cache?: RequestCache; redirect?: RequestRedirect }> = [];
const client = createConnectionsClient(async (input, init = {}) => {
  const path = String(input);
  const method = init.method ?? 'GET';
  calls.push({ path, method, credentials: init.credentials, cache: init.cache, redirect: init.redirect });
  if (path === '/api/integrations/oauth-health' && method === 'GET') {
    // The deployed Google shape intentionally has no bearerConfigured field.
    return Response.json({ generatedAt: Date.now(), probe: false, google: health.google, x: health.x, clientSecret: 'must-never-enter-the-client-model' });
  }
  if (path === '/api/integrations/reddit/status' && method === 'GET') return Response.json(redditStatus);
  if (path === '/api/integrations/gmail/disconnect' && method === 'POST') {
    health = { ...health, google: { ...health.google, connected: false, accountEmail: undefined } };
    return Response.json({ ok: true });
  }
  if (path === '/api/integrations/x/disconnect' && method === 'POST') {
    health = { ...health, x: { ...health.x, connected: false, username: undefined } };
    return Response.json({ ok: true });
  }
  if (path === '/api/integrations/reddit/disconnect' && method === 'POST') {
    redditStatus = { ...redditStatus, connected: false, username: undefined, readEnabled: false };
    return Response.json({ ok: true });
  }
  throw new Error(`Unexpected connection request: ${method} ${path}`);
});

const container = dom.window.document.getElementById('root');
const opener = dom.window.document.getElementById('settings-opener');
assert.ok(container && opener);
opener.focus();
const root = createRoot(container);
const changed: string[] = [];
type PopupStub = { closed: boolean; location: { href: string }; close(): void };
const popupWindows: PopupStub[] = [];
const originalOpen = Object.getOwnPropertyDescriptor(dom.window, 'open');
Object.defineProperty(dom.window, 'open', {
  configurable: true,
  value: (url: string) => {
    const popup: PopupStub = { closed: false, location: { href: url }, close() { this.closed = true; } };
    popupWindows.push(popup);
    return popup as unknown as Window;
  },
});

// The connections page and the step guides draw this hook's answers; here they are shown as plain words.
function SignIn({ client: own = client, onChanged }: { client?: ConnectionsClient; onChanged?(provider: string): void }) {
  const signIn = useAccountSignIn({ open: true, client: own, onChanged });
  const people = [signIn.status('gmail')?.connected && signIn.status('gmail')?.accountEmail, signIn.status('x')?.connected && `@${signIn.status('x')?.username}`, signIn.reddit?.connected && `u/${signIn.reddit.username}`];
  return <div><p>{people.filter(Boolean).join(' ')}</p>{signIn.loading && <p>Checking</p>}{signIn.notice && <p role="status">{signIn.notice}</p>}
    {[signIn.error, signIn.statusError, signIn.redditStatusError].filter(Boolean).map(text => <p role="alert" key={text}>{text}</p>)}
    {(['gmail', 'x', 'reddit'] as const).map(provider => { const name = { gmail: 'Gmail', x: 'X', reddit: 'Reddit' }[provider]; return <React.Fragment key={provider}>
      <button disabled={!signIn.canStart(provider) || signIn.busy !== null} onClick={() => signIn.start(provider)}>Connect {name}</button><button onClick={() => void signIn.disconnect(provider)}>Disconnect {name}</button></React.Fragment>; })}</div>;
}
const Harness = () => <SignIn onChanged={provider => changed.push(provider)} />;

const settle = async () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const button = (name: string) => {
  const found = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === name);
  assert.ok(found, `Expected button: ${name}`);
  return found;
};
const dispatchOAuth = (popup: PopupStub, type: string, origin = 'http://localhost:3000') => {
  const event = new dom.window.MessageEvent('message', { origin, data: { type, token: 'untrusted-display-token' } });
  Object.defineProperty(event, 'source', { value: popup as unknown as Window });
  dom.window.dispatchEvent(event);
};

try {
  assert.equal(oauthStartUrl(health, 'gmail', 'http://localhost:3000'),
    'http://localhost:3000/auth/google/start?origin=http%3A%2F%2Flocalhost%3A3000');
  assert.throws(() => oauthStartUrl({
    ...health,
    google: { ...health.google, startUrl: 'https://attacker.example/auth/google/start' },
  }, 'gmail', 'http://localhost:3000'), /invalid/i, 'OAuth redirects must stay on the application origin');

  await act(async () => { root.render(<Harness />); });
  await settle();
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
  assert.equal(calls[0]?.path, '/api/integrations/oauth-health', 'the panel reads only the no-probe metadata route');
  assert.equal(calls[0]?.method, 'GET');
  assert.equal(calls[0]?.credentials, 'same-origin');
  assert.equal(calls[0]?.cache, 'no-store');
  assert.equal(calls[0]?.redirect, 'error');
  assert.equal(redditOAuthStartUrl(redditStatus, 'http://localhost:3000'),
    'http://localhost:3000/auth/reddit/start?origin=http%3A%2F%2Flocalhost%3A3000');
  assert.ok(button('Connect Reddit'), 'Reddit status is fetched separately and exposes its OAuth action');
  assert.doesNotMatch(container.textContent || '', /must-never-enter-the-client-model|untrusted-display-token/);
  await act(async () => { button('Connect Gmail').click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  assert.equal(popupWindows.length, 1);
  assert.equal(new URL(popupWindows[0].location.href).pathname, '/auth/google/start');
  popupWindows[0].close();
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 650)); });
  assert.ok(!button('Connect Gmail').disabled, 'closing the OAuth popup clears the busy state');
  assert.match(container.textContent || '', /sign-in window closed before it finished/i);

  await act(async () => { button('Connect Gmail').click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  const gmailPopup = popupWindows[1];
  const beforeRejectedMessage = calls.length;
  dispatchOAuth(gmailPopup, 'GMAIL_AUTH_SUCCESS', 'https://attacker.example');
  await settle();
  assert.equal(calls.length, beforeRejectedMessage, 'untrusted origins cannot complete OAuth in the UI');
  health = { ...health, google: { ...health.google, connected: true, accountEmail: 'owner@example.test' } };
  await act(async () => { dispatchOAuth(gmailPopup, 'GMAIL_AUTH_SUCCESS'); await new Promise((resolve) => setTimeout(resolve, 0)); });
  assert.match(container.textContent || '', /owner@example\.test/);
  assert.match(container.textContent || '', /Gmail is connected/);
  assert.ok(changed.includes('gmail'));
  assert.doesNotMatch(container.textContent || '', /untrusted-display-token/);

  await act(async () => { button('Disconnect Gmail').click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  assert.ok(calls.some((call) => call.path === '/api/integrations/gmail/disconnect' && call.method === 'POST'));
  assert.equal(calls.some((call) => call.path.includes('/messages') || call.path.includes('/connectors/invoke')), false,
    'connection refresh and disconnect never trigger provider content reads');
  assert.equal(health.google.connected, false);

  await act(async () => { button('Connect Reddit').click(); });
  const redditPopup = popupWindows.at(-1);
  assert.ok(redditPopup);
  assert.equal(new URL(redditPopup.location.href).pathname, '/auth/reddit/start', 'Reddit uses its own OAuth start route');
  const beforeRejectedRedditMessage = calls.length;
  dispatchOAuth(redditPopup, 'REDDIT_AUTH_SUCCESS', 'https://attacker.example');
  await settle();
  assert.equal(calls.length, beforeRejectedRedditMessage, 'a Reddit callback from an untrusted origin is ignored');
  redditStatus = { ...redditStatus, connected: true, username: 'reddit_reader', readEnabled: false };
  await act(async () => { dispatchOAuth(redditPopup, 'REDDIT_AUTH_SUCCESS'); await new Promise((resolve) => setTimeout(resolve, 0)); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
  assert.match(container.textContent || '', /u\/reddit_reader/);
  assert.match(container.textContent || '', /Reddit is connected/);
  assert.ok(changed.includes('reddit'));
  assert.equal(calls.some((call) => call.path === '/api/connectors/invoke'), false, 'OAuth status checks never fetch Reddit content');
  await act(async () => { button('Disconnect Reddit').click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  await settle();
  assert.ok(calls.some((call) => call.path === '/api/integrations/reddit/disconnect' && call.method === 'POST'));
  assert.equal(redditStatus.connected, false);

  await act(async () => { button('Connect X').click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  const xPopup = popupWindows.at(-1);
  assert.ok(xPopup);
  assert.equal(new URL(xPopup.location.href).pathname, '/auth/x/start', 'X uses its existing OAuth start route');
  health = { ...health, x: { ...health.x, connected: true, username: 'researcher' } };
  await act(async () => { dispatchOAuth(xPopup, 'X_AUTH_SUCCESS'); await new Promise((resolve) => setTimeout(resolve, 0)); });
  assert.match(container.textContent || '', /@researcher/);
  assert.ok(changed.includes('x'));

  // Missing OAuth keys are setup, not an invented connection: the sign-in button cannot start.
  health = { ...health, google: { ...health.google, clientConfigured: false, secretConfigured: false } };
  await act(async () => { root.unmount(); });
  const keyRoot = createRoot(container);
  await act(async () => { keyRoot.render(<SignIn />); });
  await settle();
  assert.ok(button('Connect Gmail').disabled, 'without its two keys Google sign-in cannot start');
  await act(async () => { keyRoot.unmount(); });

  // The center launcher performs a fresh, read-only readiness check after the
  // click and navigates the synchronously opened popup directly to native OAuth.
  health = { ...health, x: { ...health.x, connected: false, username: undefined } };
  const launcherRoot = createRoot(container);
  let configurationRequested = '';
  const launcherChanged: string[] = [];
  await act(async () => {
    launcherRoot.render(<ConnectionLauncher provider="x" client={client}
      onChanged={(provider) => launcherChanged.push(provider)}
      onConfigure={(provider) => { configurationRequested = provider; }} />);
  });
  await act(async () => { button('Connect X').click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  const launchedPopup = popupWindows.at(-1);
  assert.ok(launchedPopup);
  assert.equal(new URL(launchedPopup.location.href).pathname, '/auth/x/start');
  health = { ...health, x: { ...health.x, connected: true, username: 'launcher_user' } };
  await act(async () => { dispatchOAuth(launchedPopup, 'X_AUTH_SUCCESS'); await new Promise((resolve) => setTimeout(resolve, 0)); });
  assert.match(container.textContent || '', /X is connected/);
  assert.ok(launcherChanged.includes('x'));
  health = { ...health, x: { ...health.x, connected: false, username: undefined } };
  await act(async () => { button('Connect X').click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  const closedLauncherPopup = popupWindows.at(-1);
  assert.ok(closedLauncherPopup);
  closedLauncherPopup.close();
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 750)); });
  assert.ok(!button('Connect X').disabled, 'closing the launcher OAuth popup clears its busy state');
  assert.match(container.textContent || '', /sign-in window closed before it finished/i);
  await act(async () => { launcherRoot.unmount(); });

  const redditLauncherRoot = createRoot(container);
  const redditLauncherChanged: string[] = [];
  await act(async () => {
    redditLauncherRoot.render(<ConnectionLauncher provider="reddit" client={client} onChanged={(provider) => redditLauncherChanged.push(provider)} />);
  });
  await act(async () => { button('Connect Reddit').click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  const redditLauncherPopup = popupWindows.at(-1);
  assert.ok(redditLauncherPopup);
  assert.equal(new URL(redditLauncherPopup.location.href).pathname, '/auth/reddit/start');
  redditStatus = { ...redditStatus, connected: true, username: 'launcher_reader' };
  await act(async () => { dispatchOAuth(redditLauncherPopup, 'REDDIT_AUTH_SUCCESS'); await new Promise((resolve) => setTimeout(resolve, 0)); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 15)); });
  assert.match(container.textContent || '', /Reddit is connected/);
  assert.ok(redditLauncherChanged.includes('reddit'));
  await act(async () => { redditLauncherRoot.unmount(); });
  redditStatus = { ...redditStatus, connected: false, username: undefined };

  health = { ...health, google: { ...health.google, connected: false, accountEmail: undefined, clientConfigured: false, secretConfigured: false } };
  const setupRoot = createRoot(container);
  await act(async () => {
    setupRoot.render(<ConnectionLauncher provider="gmail" client={client} onConfigure={(provider) => { configurationRequested = provider; }} />);
  });
  await act(async () => { button('Connect Gmail').click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  assert.equal(configurationRequested, 'gmail', 'unconfigured OAuth opens the Connections setup path');
  assert.equal(popupWindows.at(-1)?.location.href, 'about:blank', 'unconfigured readiness never starts OAuth');
  assert.match(container.textContent || '', /not set up yet\. The steps on the Connections page do it\./);
  await act(async () => { setupRoot.unmount(); });

  // A dead temporary X callback is a setup failure, never a popup that lands
  // on an unreachable host. The operator can still reach local key settings.
  health = {
    ...health,
    x: {
      ...health.x,
      ready: false,
      redirectUri: 'https://expired.trycloudflare.com/auth/x/callback',
      issues: ['X callback hostname no longer resolves. Configure a live, stable X_REDIRECT_URI and register exactly that callback in the X Developer Portal; then restart the server.'],
    },
  };
  const offlineRoot = createRoot(container);
  await act(async () => {
    offlineRoot.render(<SignIn />);
  });
  await settle();
  const popupCountBeforeOffline = popupWindows.length;
  assert.ok(button('Connect X').disabled, 'a dead return address never opens a sign-in window');
  assert.equal(popupWindows.length, popupCountBeforeOffline);
  await act(async () => { offlineRoot.unmount(); });

  const offlineLauncherRoot = createRoot(container);
  await act(async () => {
    offlineLauncherRoot.render(<ConnectionLauncher provider="x" client={client} onConfigure={(provider) => { configurationRequested = provider; }} />);
  });
  await act(async () => { button('Connect X').click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  assert.equal(configurationRequested, 'x');
  assert.equal(popupWindows.at(-1)?.location.href, 'about:blank', 'the launcher never navigates to a known dead callback');
  assert.ok(popupWindows.at(-1)?.closed, 'the temporary blank popup closes after the readiness check');
  assert.match(container.textContent || '', /callback hostname no longer resolves/);
  await act(async () => { offlineLauncherRoot.unmount(); });

  const windowTimeoutDescriptor = Object.getOwnPropertyDescriptor(dom.window, 'setTimeout');
  const nativeWindowSetTimeout = dom.window.setTimeout.bind(dom.window);
  const fireStatusTimeouts: Array<() => void> = [];
  Object.defineProperty(dom.window, 'setTimeout', {
    configurable: true,
    value: (callback: TimerHandler, delay?: number, ...args: unknown[]) => {
      if (delay === 8_000 && typeof callback === 'function') {
        fireStatusTimeouts.push(() => callback(...args));
        return 9_001;
      }
      return nativeWindowSetTimeout(callback, delay, ...args);
    },
  });
  const timeoutClient: ConnectionsClient = {
    status(signal) {
      return new Promise<ConnectionsHealth>((_resolve, reject) => {
        if (signal?.aborted) reject(signal.reason);
        else signal?.addEventListener('abort', () => reject(signal?.reason), { once: true });
      });
    },
    async redditStatus() { return redditStatus; },
    async disconnect() {},
  };
  const timeoutRoot = createRoot(container);
  await act(async () => { timeoutRoot.render(<SignIn client={timeoutClient} />); });
  await settle();
  assert.ok(fireStatusTimeouts.length >= 2, 'the panel arms separate bounded legacy and Reddit status requests');
  await act(async () => { fireStatusTimeouts[0]?.(); await Promise.resolve(); });
  assert.ok([...container.querySelectorAll('[role="alert"]')].some((item) => /Connection status check timed out/.test(item.textContent || '')));
  assert.doesNotMatch(container.textContent || '', /Checking/,
    'a timed-out request leaves checking state and reports unavailable status');
  await act(async () => { timeoutRoot.unmount(); });
  if (windowTimeoutDescriptor) Object.defineProperty(dom.window, 'setTimeout', windowTimeoutDescriptor);
  else Reflect.deleteProperty(dom.window, 'setTimeout');

  console.log('Connections panel keeps legacy health independent and verifies guarded Reddit OAuth/disconnect through its separate status route.');
} finally {
  await act(async () => { try { root.unmount(); } catch { /* already unmounted */ } });
  for (const popup of popupWindows) popup.close();
  if (originalOpen) Object.defineProperty(dom.window, 'open', originalOpen);
  else Reflect.deleteProperty(dom.window, 'open');
  for (const key of keys) {
    const descriptor = previous.get(key);
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  dom.window.close();
}
