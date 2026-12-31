import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { ConnectorStore } from '../src/features/external-apps/server/connectors/connectorStore';
import { ConnectorGateway } from '../src/features/external-apps/server/connectors/gateway';
import { ConnectorError } from '../src/features/external-apps/server/connectors/types';
import { OAuthTokenStore } from '../src/features/external-apps/server/oauth/oauthTokenStore';
import { registerRedditHost } from '../src/features/external-apps/server/connectors/redditHost';

process.env.GODS_EYE_VAULT_KEY ||= 'reddit-host-composition-test-key-only';

const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-reddit-host-'));
const oauthStore = new OAuthTokenStore(path.join(tempDirectory, 'oauth-tokens.json'));
const connectorStore = new ConnectorStore(':memory:');
const clientId = 'fixture-reddit-client-id';
const clientSecret = 'fixture-reddit-client-secret';
const userAgent = 'web:gods-eye:reddit-host-test (by /u/fixture)';
const currentScopes = 'identity read mysubreddits history';
const oauthCalls: Array<{ url: URL; method: string }> = [];
let refreshCalls = 0;
let holdRefresh = false;
let releaseRefresh: (() => void) | undefined;
let refreshStarted: (() => void) | undefined;
let accessTokenForRefresh = 'fixture-reddit-access-refreshed';

const postThing = {
  kind: 't3',
  data: {
    id: 'post123', title: 'Fixture Reddit post', selftext: 'Fixture body', author: 'fixture_user',
    subreddit: 'technology', permalink: '/r/technology/comments/post123/fixture/', score: -7,
    num_comments: 2, created_utc: 1_700_000_000,
  },
};
const apiResponse = (payload: unknown) => Response.json(payload, { headers: {
  'x-ratelimit-used': '99.5', 'x-ratelimit-remaining': '12.9', 'x-ratelimit-reset': '9.8',
} });
const listing = (children: unknown[], after: unknown = null) => apiResponse({ data: { children, after } });

const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = input instanceof URL ? input : new URL(String(input));
  const method = init?.method || 'GET';
  const headers = new Headers(init?.headers);
  oauthCalls.push({ url, method });
  assert.equal(init?.redirect, 'error', 'provider requests reject redirects');
  assert.equal(init?.cache, 'no-store', 'provider responses are not cached');
  assert.ok(init?.signal instanceof AbortSignal, 'provider requests are bounded by abort timeouts');
  assert.equal(headers.get('user-agent'), userAgent, 'every Reddit request has the configured User-Agent');

  if (url.href === 'https://www.reddit.com/api/v1/access_token') {
    refreshCalls += 1;
    assert.equal(method, 'POST');
    assert.equal(headers.get('authorization'), `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`);
    const form = new URLSearchParams(String(init?.body || ''));
    assert.equal(form.get('grant_type'), 'refresh_token');
    assert.equal(form.get('refresh_token'), 'fixture-reddit-refresh-token');
    if (holdRefresh) {
      refreshStarted?.();
      return new Promise<Response>((resolve) => { releaseRefresh = () => resolve(Response.json({
        access_token: accessTokenForRefresh,
        refresh_token: 'fixture-reddit-refresh-token',
        expires_in: 3_600,
        scope: currentScopes,
      })); });
    }
    await new Promise((resolve) => setTimeout(resolve, 15));
    return Response.json({
      access_token: accessTokenForRefresh,
      refresh_token: 'fixture-reddit-refresh-token',
      expires_in: 3_600,
      scope: currentScopes,
    });
  }

  assert.equal(url.origin, 'https://oauth.reddit.com', 'all Reddit data requests use the fixed OAuth API origin');
  assert.equal(method, 'GET', 'the Reddit provider adapter is read-only');
  assert.ok(['fixture-reddit-access-original', 'fixture-reddit-access-refreshed', 'fixture-reddit-access-replacement']
    .includes((headers.get('authorization') || '').replace(/^Bearer /, '')));

  if (url.pathname === '/api/v1/me') {
    return apiResponse({ id: 'reddit-user-42', name: 'fixture_redditor', link_karma: 12, comment_karma: 34 });
  }
  if (url.pathname === '/best.json' || url.pathname === '/r/technology/hot.json' || url.pathname === '/search.json') {
    return listing([postThing]);
  }
  if (url.pathname === '/r/technology/comments/post123.json') {
    return apiResponse([
      { data: { children: [postThing], after: null } },
      { data: { children: [{ kind: 't1', data: {
        id: 'comment123', body: 'Fixture comment', author: 'commenter', subreddit: 'technology',
        link_id: 't3_post123', permalink: '/r/technology/comments/post123/fixture/comment123/', score: -3,
      } }], after: null } },
    ]);
  }
  if (url.pathname === '/subreddits/mine/subscriber.json') {
    return listing([{ kind: 't5', data: { id: 'technology-id', display_name: 'technology', title: 'Technology',
      public_description: 'Technology community', subscribers: 123 } }]);
  }
  if (url.pathname === '/user/me/saved.json') {
    return listing([postThing, { kind: 't1', data: {
      id: 'savedcomment', body: 'Saved comment', author: 'commenter', subreddit: 'technology',
      link_id: 't3_post123', permalink: '/r/technology/comments/post123/fixture/savedcomment/', score: 3,
    } }]);
  }
  throw new Error(`Unexpected fixture request: ${method} ${url.href}`);
}) as typeof fetch;

const app = express();
const registration = registerRedditHost(app, {
  store: oauthStore,
  getConfig: () => ({
    clientId,
    clientSecret,
    redirectUri: 'https://app.example.test/auth/reddit/callback',
    userAgent,
  }),
  read: (_req, _res, next) => next(),
  mutate: (_req, _res, next) => next(),
  getAppOrigin: () => 'https://app.example.test',
  nonce: () => 'reddit-host-test-nonce',
  readEnabled: () => connectorStore.isCapabilityEnabled('reddit', 'reddit.read'),
  onConnectionChanged: () => connectorStore.setRedditReadSettings({ readEnabled: false }),
  fetchImpl: fakeFetch,
});

const initial = oauthStore.saveNewConnection('reddit', {
  accessToken: 'fixture-reddit-access-original',
  refreshToken: 'fixture-reddit-refresh-token',
  expiresAt: Date.now() + 3_600_000,
  scope: currentScopes,
  connectedAt: Date.now(),
  accountId: 'reddit-user-42',
  username: 'fixture_redditor',
});

for (const capability of ['reddit.read', 'reddit.profile', 'reddit.subscriptions', 'reddit.saved']) {
  connectorStore.initializeCapability('reddit', capability, false);
}

const operator = Object.freeze({ actor: 'trusted-reddit-operator' });
const agent = Object.freeze({ actor: 'trusted-reddit-agent' });
const agentPrincipal = { kind: 'agent' as const, grantScope: 'reddit-fixture-read' };
const gateway = new ConnectorGateway({
  store: connectorStore,
  drivers: [registration.driver],
  connection: registration.resolveConnection,
  authenticate: (actor) => actor === operator ? { kind: 'operator' } : actor === agent ? agentPrincipal : null,
});

function expectCode(promise: Promise<unknown>, code: ConnectorError['code']) {
  return assert.rejects(promise, (error: unknown) => error instanceof ConnectorError && error.code === code);
}

try {
  assert.equal(registration.connectorId, 'reddit');
  assert.deepEqual(registration.resolveConnection('other'), null);
  assert.deepEqual(registration.resolveConnection('reddit'), {
    accountId: 'reddit-user-42', generation: String(initial.connectedAt),
    scopes: ['identity', 'read', 'mysubreddits', 'history'],
  });
  assert.equal(registration.driver.operations.length, 7, 'the host composes all seven bounded Reddit read operations');
  assert.equal(oauthCalls.length, 0, 'host/Gateway mounting and connection resolution perform no Reddit I/O');

  await expectCode(gateway.invoke(operator, 'reddit.home', {}), 'capability_disabled');
  assert.equal(oauthCalls.length, 0, 'default-off blocks provider I/O');

  connectorStore.setRedditReadSettings({ readEnabled: true, profileEnabled: true, subscriptionsEnabled: true, savedEnabled: true });
  const results = await Promise.all([
    gateway.invoke(operator, 'reddit.profile', {}),
    gateway.invoke(operator, 'reddit.home', { limit: 5 }),
    gateway.invoke(operator, 'reddit.subreddit', { subreddit: 'technology', limit: 5 }),
    gateway.invoke(operator, 'reddit.search', { query: 'fixture search', limit: 5 }),
    gateway.invoke(operator, 'reddit.comments', { postId: 'post123', subreddit: 'technology' }),
    gateway.invoke(operator, 'reddit.subscriptions', { limit: 5 }),
    gateway.invoke(operator, 'reddit.saved', { limit: 5 }),
  ]);
  assert.deepEqual(results.map((result) => result.status), Array(7).fill('completed'));
  const completedResults = results.map((result) => {
    if (result.status !== 'completed') throw new Error('Reddit read fixture did not complete.');
    return result;
  });
  const resultById = new Map(completedResults.map((result) => [result.operationId, result.result as Record<string, unknown>]));
  assert.equal((resultById.get('reddit.profile') as { username: string }).username, 'fixture_redditor');
  const homeResult = resultById.get('reddit.home') as {
    items: Array<{ title: string; score?: number }>;
    rateLimit: { used: number | null; remaining: number | null; resetAfterSeconds: number | null };
  };
  assert.equal(homeResult.items[0].title, 'Fixture Reddit post');
  assert.equal(homeResult.items[0].score, -7, 'negative post scores are preserved as signed safe integers');
  assert.deepEqual(homeResult.rateLimit, { used: 99, remaining: 12, resetAfterSeconds: 9 },
    'fractional Reddit rate-limit headers are floored at the driver boundary');
  const commentsResult = resultById.get('reddit.comments') as { comments: Array<{ text: string; score?: number }> };
  assert.equal(commentsResult.comments[0].text, 'Fixture comment');
  assert.equal(commentsResult.comments[0].score, -3, 'negative comment scores are preserved as signed safe integers');
  assert.equal(((resultById.get('reddit.subscriptions')?.items as Array<{ name: string }>)[0]).name, 'technology');
  assert.equal(((resultById.get('reddit.saved')?.items as unknown[]).length), 2);
  assert.equal(oauthCalls.filter((call) => call.url.origin === 'https://oauth.reddit.com').length, 7);

  connectorStore.setGrant(agentPrincipal.grantScope, 'reddit', 'reddit.read', {});
  const agentComments = await gateway.invoke(agent, 'reddit.comments', { postId: 'post123', subreddit: 'technology' });
  assert.equal(agentComments.status, 'completed');
  if (agentComments.status !== 'completed') throw new Error('Reddit agent read fixture did not complete.');
  assert.equal((agentComments.result as { post: { title: string; score?: number } }).post.title, 'Fixture Reddit post',
    'comment projection validates its compact post shape against the runtime agent-output schema');
  assert.equal((agentComments.result as { post: { score?: number } }).post.score, -7,
    'agent output retains a negative signed post score');
  assert.doesNotMatch(JSON.stringify(agentComments.result), /fixture-reddit-access/);

  const beforeScopeDenial = oauthCalls.length;
  oauthStore.save('reddit', { ...oauthStore.read().reddit!, scope: 'identity read mysubreddits' });
  await expectCode(gateway.invoke(operator, 'reddit.saved', { limit: 5 }), 'scope_missing');
  assert.equal(oauthCalls.length, beforeScopeDenial, 'missing capability scopes are rejected before provider I/O');

  // Multiple operations near expiry share one refresh and keep the same generation.
  oauthStore.save('reddit', { ...oauthStore.read().reddit!, scope: currentScopes, expiresAt: Date.now() + 500 });
  accessTokenForRefresh = 'fixture-reddit-access-refreshed';
  const generationBeforeRefresh = oauthStore.read().reddit!.connectedAt;
  const beforeParallelRefresh = refreshCalls;
  await Promise.all([
    gateway.invoke(operator, 'reddit.home', { limit: 2 }),
    gateway.invoke(operator, 'reddit.search', { query: 'refresh flight', limit: 2 }),
  ]);
  assert.equal(refreshCalls, beforeParallelRefresh + 1, 'concurrent operations share one OAuth refresh');
  assert.equal(oauthStore.read().reddit?.accessToken, 'fixture-reddit-access-refreshed');
  assert.equal(oauthStore.read().reddit?.connectedAt, generationBeforeRefresh, 'CAS refresh preserves the connection generation');

  // A reconnect while refresh is pending wins the existing token-store CAS.
  oauthStore.save('reddit', { ...oauthStore.read().reddit!, expiresAt: Date.now() - 1 });
  holdRefresh = true;
  refreshStarted = undefined;
  releaseRefresh = undefined;
  const sawRefresh = new Promise<void>((resolve) => { refreshStarted = resolve; });
  const beforeRaceProviderReads = oauthCalls.filter((call) => call.url.origin === 'https://oauth.reddit.com').length;
  const racingRead = gateway.invoke(operator, 'reddit.home', { limit: 1 });
  await sawRefresh;
  const oldConnection = oauthStore.read().reddit!;
  oauthStore.saveNewConnection('reddit', {
    ...oldConnection,
    accessToken: 'fixture-reddit-access-replacement',
    connectedAt: oldConnection.connectedAt + 1,
    accountId: 'reddit-user-replacement',
    username: 'replacement_account',
    expiresAt: Date.now() + 3_600_000,
  });
  accessTokenForRefresh = 'fixture-reddit-access-stale-refresh';
  assert.ok(releaseRefresh);
  releaseRefresh();
  await expectCode(racingRead, 'connection_changed');
  holdRefresh = false;
  assert.equal(oauthStore.read().reddit?.accessToken, 'fixture-reddit-access-replacement',
    'a late refresh cannot overwrite a newly reconnected account');
  assert.equal(oauthStore.read().reddit?.accountId, 'reddit-user-replacement');
  assert.equal(oauthCalls.filter((call) => call.url.origin === 'https://oauth.reddit.com').length, beforeRaceProviderReads,
    'a stale refresh cannot lead to a provider data read');
} finally {
  connectorStore.close();
  fs.rmSync(tempDirectory, { recursive: true, force: true });
}

console.log('externalAppsRedditHost: Gateway composition, read-only operations, capability/scope gates, refresh CAS passed');
