import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express, { type Request, type RequestHandler, type Response } from 'express';
import { once } from 'node:events';
import { OAuthTokenStore } from '../src/features/external-apps/server/oauth/oauthTokenStore';
import { RedditOAuthFlowStore, registerRedditHost } from '../src/features/external-apps/server/connectors/redditHost';

const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-reddit-oauth-'));
const previousVaultKey = process.env.GODS_EYE_VAULT_KEY;
process.env.GODS_EYE_VAULT_KEY = 'reddit-oauth-test-key-only';
const oauthCode = 'fixture-oauth-code-never-persisted';
const accessToken = 'fixture-reddit-access-token-never-persisted';
const refreshToken = 'fixture-reddit-refresh-token-never-persisted';
const clientId = 'fixture-reddit-client-id';
const clientSecret = 'fixture-reddit-client-secret-never-echo';
const userAgent = 'web:gods-eye:test (by /u/fixture)';

let flowClock = 10_000;
const expiryFlows = new RedditOAuthFlowStore(() => flowClock);
let expiryRedirect = '';
let expiryCookie = '';
const expiryRequest = {
  protocol: 'https',
  socket: { remoteAddress: 'fixture-expiry-peer' },
  query: {},
  headers: {},
  get(name: string) { return name.toLowerCase() === 'host' ? 'reddit.example.test' : undefined; },
} as unknown as Request;
const expiryResponse = {
  setHeader() { return this; },
  cookie(name: string, value: string) { expiryCookie = `${name}=${value}`; return this; },
  redirect(url: string) { expiryRedirect = url; return this; },
  status() { return this; },
  send() { return this; },
  clearCookie() { return this; },
} as unknown as Response;
expiryFlows.begin(expiryRequest, expiryResponse, {
  targetOrigin: 'https://app.example.test',
  redirectUri: 'https://reddit.example.test/auth/reddit/callback',
  clientId: 'fixture-expiry-client',
});
const expiringState = new URL(expiryRedirect).searchParams.get('state') || '';
const expiredRequest = {
  ...expiryRequest,
  query: { state: expiringState },
  headers: { cookie: expiryCookie },
} as unknown as Request;
flowClock += 10 * 60_000 + 1;
assert.equal(expiryFlows.pendingCount(), 0, 'expired Reddit OAuth state is evicted after its ten-minute TTL');
assert.equal(expiryFlows.consume(expiredRequest, expiryResponse, 'fixture-expiry-client'), null,
  'an expired browser-bound state cannot be consumed');

const calls: Array<{ url: URL; method: string; headers: Headers; body: string }> = [];
let tokenExchanges = 0;
let profileReads = 0;
let revocations = 0;
let connectionChangedCalls = 0;
let readEnabled = false;
const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = input instanceof URL ? input : new URL(String(input));
  const method = init?.method || 'GET';
  const headers = new Headers(init?.headers);
  const body = init?.body instanceof URLSearchParams ? init.body.toString() : String(init?.body || '');
  calls.push({ url, method, headers, body });
  assert.equal(init?.redirect, 'error', 'OAuth requests must reject redirects');
  assert.equal(init?.cache, 'no-store', 'OAuth requests must not be cached');
  assert.ok(init?.signal instanceof AbortSignal, 'OAuth requests must have an abort timeout');
  assert.equal(headers.get('user-agent'), userAgent, 'every Reddit OAuth/API request carries the configured User-Agent');

  if (url.href === 'https://www.reddit.com/api/v1/access_token') {
    tokenExchanges += 1;
    assert.equal(method, 'POST');
    assert.equal(headers.get('authorization'), `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`);
    assert.equal(headers.get('content-type'), 'application/x-www-form-urlencoded');
    const form = new URLSearchParams(body);
    assert.equal(form.get('grant_type'), 'authorization_code');
    assert.equal(form.get('code'), oauthCode);
    assert.equal(form.get('redirect_uri'), `${origin}/auth/reddit/callback`);
    return Response.json({
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: 3_600,
      token_type: 'bearer',
      scope: 'identity read mysubreddits history',
    });
  }
  if (url.href === 'https://oauth.reddit.com/api/v1/me') {
    profileReads += 1;
    assert.equal(method, 'GET');
    assert.equal(headers.get('authorization'), `Bearer ${accessToken}`);
    return Response.json({
      id: 'reddit-user-fixture-42',
      name: 'fixture_redditor',
      created_utc: 1_600_000_000,
      link_karma: 12,
      comment_karma: 34,
      provider_private_field: 'must-not-cross-profile-boundary',
    });
  }
  if (url.href === 'https://www.reddit.com/api/v1/revoke_token') {
    revocations += 1;
    assert.equal(method, 'POST');
    const form = new URLSearchParams(body);
    assert.equal(form.get('token'), refreshToken);
    assert.equal(form.get('token_type_hint'), 'refresh_token');
    return new Response(null, { status: 204 });
  }
  throw new Error(`Unexpected fixture request: ${method} ${url.href}`);
}) as typeof fetch;

const app = express();
let readGuardCalls = 0;
let mutateGuardCalls = 0;
const read: RequestHandler = (_req, _res, next) => { readGuardCalls += 1; next(); };
const mutate: RequestHandler = (_req, _res, next) => { mutateGuardCalls += 1; next(); };
const tokenStore = new OAuthTokenStore(path.join(tempDirectory, 'oauth-tokens.json'));
let origin = '';
registerRedditHost(app, {
  store: tokenStore,
  getConfig: () => ({
    clientId,
    clientSecret,
    redirectUri: `${origin}/auth/reddit/callback`,
    userAgent,
  }),
  read,
  mutate,
  getAppOrigin: () => origin,
  nonce: () => 'reddit-test-csp-nonce',
  readEnabled: () => readEnabled,
  onConnectionChanged: () => { connectionChangedCalls += 1; readEnabled = false; },
  fetchImpl: fakeFetch,
});

const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
assert.ok(address && typeof address === 'object');
origin = `http://127.0.0.1:${address.port}`;

function getErrorCode(html: string) {
  const block = html.match(/<script nonce="[^"]+" id="oauth-result-data" type="application\/json">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(block, 'OAuth result includes an inert result payload');
  return JSON.parse(block).eventPayload.error as string;
}

async function begin() {
  const response = await fetch(`${origin}/auth/reddit/start?origin=${encodeURIComponent('https://attacker.example')}`, { redirect: 'manual' });
  assert.equal(response.status, 302);
  const authorization = new URL(response.headers.get('location') || '');
  assert.equal(authorization.origin, 'https://www.reddit.com');
  assert.equal(authorization.pathname, '/api/v1/authorize');
  assert.equal(authorization.searchParams.get('client_id'), clientId);
  assert.equal(authorization.searchParams.get('response_type'), 'code');
  assert.equal(authorization.searchParams.get('redirect_uri'), `${origin}/auth/reddit/callback`);
  assert.equal(authorization.searchParams.get('duration'), 'permanent');
  assert.equal(authorization.searchParams.get('scope'), 'identity read mysubreddits history');
  const state = authorization.searchParams.get('state') || '';
  assert.match(state, /^[A-Za-z0-9_-]{43}$/);
  const setCookie = response.headers.getSetCookie().find((value) => value.includes('gods-eye-reddit-oauth-')) || '';
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.match(setCookie, /Max-Age=600/);
  assert.match(setCookie, /Path=\/auth\/reddit\/callback/);
  assert.doesNotMatch(setCookie, /Domain=|Secure/);
  return { state, cookie: setCookie.split(';')[0] };
}

async function callback(flow: { state: string; cookie: string }, options: { cookie?: string; code?: string; error?: string } = {}) {
  const params = new URLSearchParams({ state: flow.state });
  if (options.code) params.set('code', options.code);
  if (options.error) params.set('error', options.error);
  return fetch(`${origin}/auth/reddit/callback?${params}`, {
    headers: options.cookie === '' ? {} : { Cookie: options.cookie || flow.cookie },
  });
}

try {
  const first = await begin();
  const other = await begin();
  assert.notEqual(first.state, other.state);
  assert.notEqual(first.cookie, other.cookie, 'parallel OAuth attempts receive independent browser-binding cookies');

  const missingBinding = await callback(first, { code: oauthCode, cookie: '' });
  assert.equal(missingBinding.status, 400);
  assert.equal(getErrorCode(await missingBinding.text()), 'reddit_oauth_expired');
  assert.equal(tokenExchanges, 0, 'an unbound callback cannot exchange an authorization code');

  const wrongCookieName = other.cookie.split('=')[0];
  const wrongBinding = await callback(first, { code: oauthCode, cookie: `${wrongCookieName}=${'A'.repeat(43)}` });
  assert.equal(wrongBinding.status, 400);
  assert.equal(tokenExchanges, 0, 'a different flow cookie cannot exchange a code');

  const success = await callback(first, { code: oauthCode });
  assert.equal(success.status, 200);
  const successHtml = await success.text();
  assert.match(successHtml, /REDDIT_AUTH_SUCCESS/);
  assert.doesNotMatch(successHtml, new RegExp(accessToken));
  assert.doesNotMatch(successHtml, new RegExp(refreshToken));
  assert.doesNotMatch(successHtml, new RegExp(clientSecret));
  assert.doesNotMatch(successHtml, new RegExp(oauthCode));
  const payloadBlock = successHtml.match(/id="oauth-result-data" type="application\/json">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(payloadBlock);
  const popupPayload = JSON.parse(payloadBlock);
  assert.equal(popupPayload.targetOrigin, origin, 'callback target origin comes from the trusted app dependency, not query input');
  assert.equal(popupPayload.eventPayload.accountId, 'reddit-user-fixture-42');
  assert.equal(popupPayload.eventPayload.username, 'fixture_redditor');
  assert.equal(popupPayload.eventPayload.token, 'server-managed');
  assert.equal(profileReads, 1, 'the callback performs only the required account-profile binding read');

  const encrypted = fs.readFileSync(path.join(tempDirectory, 'oauth-tokens.json'), 'utf8');
  assert.doesNotMatch(encrypted, new RegExp(`${accessToken}|${refreshToken}|${clientSecret}`));
  const saved = tokenStore.read().reddit;
  assert.equal(saved?.accountId, 'reddit-user-fixture-42');
  assert.equal(saved?.username, 'fixture_redditor');
  assert.equal(saved?.refreshToken, refreshToken);
  assert.equal(saved?.scope, 'identity read mysubreddits history');
  assert.equal(connectionChangedCalls, 1, 'a newly saved/reconnected account resets its prior capabilities');

  const status = await fetch(`${origin}/api/integrations/reddit/status`);
  assert.equal(status.status, 200);
  assert.equal(readGuardCalls, 1, 'status is protected by the injected read guard');
  assert.equal(profileReads, 1, 'status does not probe Reddit or fetch profile data');
  const statusBody = await status.json() as Record<string, unknown>;
  assert.deepEqual(statusBody, {
    connected: true,
    ready: true,
    clientConfigured: true,
    secretConfigured: true,
    userAgentConfigured: true,
    needsReauth: false,
    readEnabled: false,
    username: 'fixture_redditor',
    issues: [],
    startUrl: '/auth/reddit/start',
    redirectUri: `${origin}/auth/reddit/callback`,
  });
  assert.doesNotMatch(JSON.stringify(statusBody), new RegExp(`${accessToken}|${refreshToken}|${clientSecret}`));

  const replay = await callback(first, { code: oauthCode });
  assert.equal(replay.status, 400, 'state is one-shot after the bound callback is consumed');
  assert.equal(getErrorCode(await replay.text()), 'reddit_oauth_expired');
  assert.equal(tokenExchanges, 1, 'replayed state cannot exchange another code');

  const noCodeFlow = await begin();
  const noCode = await callback(noCodeFlow);
  assert.equal(noCode.status, 400);
  assert.equal(getErrorCode(await noCode.text()), 'reddit_oauth_missing_code');
  assert.equal(tokenExchanges, 1, 'a missing code is handled before provider exchange');

  const deniedFlow = await begin();
  const denied = await callback(deniedFlow, { error: 'access_denied' });
  assert.equal(denied.status, 400);
  assert.equal(getErrorCode(await denied.text()), 'reddit_oauth_denied');
  assert.equal(tokenExchanges, 1, 'a provider denial is consumed without token exchange');

  const generationBeforeReconnect = tokenStore.read().reddit!.connectedAt;
  readEnabled = true;
  const reconnectFlow = await begin();
  const reconnected = await callback(reconnectFlow, { code: oauthCode });
  assert.equal(reconnected.status, 200);
  assert.ok(tokenStore.read().reddit!.connectedAt > generationBeforeReconnect,
    'a successful reconnect receives a new connection generation');
  assert.equal(connectionChangedCalls, 2, 'a successful reconnect resets prior capability switches');
  assert.equal(readEnabled, false);
  assert.equal(profileReads, 2, 'reconnect performs only the callback account-binding profile read');
  assert.equal(tokenExchanges, 2);

  const crossSite = await fetch(`${origin}/auth/reddit/start`, {
    redirect: 'manual',
    headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'image' },
  });
  assert.equal(crossSite.status, 403, 'cross-site subresource navigation cannot initiate OAuth');

  const disconnected = await fetch(`${origin}/api/integrations/reddit/disconnect`, { method: 'POST' });
  assert.equal(disconnected.status, 200);
  assert.equal(mutateGuardCalls, 1, 'disconnect is protected by the injected mutation guard');
  assert.deepEqual(await disconnected.json(), { ok: true, remoteRevoked: true });
  assert.equal(revocations, 1);
  assert.equal(connectionChangedCalls, 3, 'disconnect resets all Reddit capability switches');
  assert.equal(readEnabled, false);
  assert.equal(tokenStore.read().reddit, undefined);
  assert.equal(calls.filter((call) => call.url.origin === 'https://oauth.reddit.com').every((call) => call.method === 'GET'), true);

  const disconnectedStatus = await fetch(`${origin}/api/integrations/reddit/status`);
  assert.equal(disconnectedStatus.status, 200);
  const disconnectedBody = await disconnectedStatus.json() as Record<string, unknown>;
  assert.deepEqual(disconnectedBody, {
    connected: false,
    ready: true,
    clientConfigured: true,
    secretConfigured: true,
    userAgentConfigured: true,
    needsReauth: false,
    readEnabled: false,
    issues: [],
    startUrl: '/auth/reddit/start',
    redirectUri: `${origin}/auth/reddit/callback`,
  }, 'strict disconnected status omits optional username instead of returning null');
} finally {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (previousVaultKey === undefined) delete process.env.GODS_EYE_VAULT_KEY;
  else process.env.GODS_EYE_VAULT_KEY = previousVaultKey;
  fs.rmSync(tempDirectory, { recursive: true, force: true });
}

console.log('redditOAuth: browser-bound OAuth, safe callback/status, required User-Agent, refresh-token revocation passed');
