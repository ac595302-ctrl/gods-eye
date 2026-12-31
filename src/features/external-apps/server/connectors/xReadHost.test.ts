import assert from 'node:assert/strict';
import { ConnectorStore } from './connectorStore';
import { ConnectorGateway } from './gateway';
import { ConnectorError, type Principal } from './types';
import type { StoredOAuthToken } from '../oauth/oauthTokenStore';
import { FetchXReadTransport, type XReadTransport, type XTransportResponse } from './drivers/x/xTransport';
import { registerXReadConnector, type XReadCooldown } from './xReadHost';

process.env.GODS_EYE_VAULT_KEY ||= 'x-read-host-composition-test-key-only';

class FakeXReadTransport implements XReadTransport {
  readonly calls: Array<{ path: string; params: URLSearchParams; token: string }> = [];
  response: XTransportResponse = { status: 200, payload: { data: [], meta: { result_count: 0 } } };

  async get(path: string, params: URLSearchParams, accessToken: string) {
    this.calls.push({ path, params: new URLSearchParams(params), token: accessToken });
    return this.response;
  }
}

function expectCode(promise: Promise<unknown>, code: ConnectorError['code']) {
  return assert.rejects(promise, (error: unknown) => error instanceof ConnectorError && error.code === code);
}

const store = new ConnectorStore(':memory:');
try {
  let currentToken: StoredOAuthToken | undefined = {
    accessToken: 'fixture-x-access-token-1',
    refreshToken: 'fixture-x-refresh-token',
    connectedAt: 1_790_000_000_123,
    scope: 'tweet.read users.read follows.read offline.access',
    accountId: '123456789',
    username: 'fixture_account',
  };
  let validTokenCalls = 0;
  let reconnectDuringValidToken = false;
  let cooldownActive = false;
  const recordedCooldowns: Array<number | undefined> = [];
  const cooldown: XReadCooldown = {
    assertReady() {
      if (cooldownActive) throw new ConnectorError('rate_limited', 'host cooldown', { retryAfterMs: 45_000 });
    },
    recordRateLimit(retryAfterMs) {
      recordedCooldowns.push(retryAfterMs);
      cooldownActive = true;
    },
  };
  const provider = new FakeXReadTransport();
  const registration = registerXReadConnector({
    currentToken: () => currentToken,
    validToken: async () => {
      validTokenCalls += 1;
      const token = currentToken!;
      if (reconnectDuringValidToken) {
        reconnectDuringValidToken = false;
        currentToken = { ...token, connectedAt: token.connectedAt + 1 };
      }
      return token;
    },
    ensureAccountMetadata: async (token) => token,
    cooldown,
    transport: provider,
  });

  assert.equal(registration.connectorId, 'x');
  assert.deepEqual(registration.resolveConnection('gmail'), null);
  assert.deepEqual(registration.resolveConnection('x'), {
    accountId: '123456789',
    generation: '1790000000123',
    scopes: ['tweet.read', 'users.read', 'follows.read', 'offline.access'],
  });
  assert.equal(store.isCapabilityEnabled('x', 'x.read'), false, 'host registration does not enable the X capability switch');
  assert.equal(store.isCapabilityEnabled('x', 'x.following'), false, 'host registration leaves following disabled by default');
  assert.equal(validTokenCalls, 0, 'constructing/registering the host does not refresh OAuth or call a provider');
  assert.equal(provider.calls.length, 0);

  store.initializeCapability('x', 'x.read', true);
  store.initializeCapability('x', 'x.following', true);
  const operatorActor = Object.freeze({ operator: true });
  const agentActor = Object.freeze({ agent: true });
  const ungrantedAgentActor = Object.freeze({ ungrantedAgent: true });
  const agent: Principal = { kind: 'agent', grantScope: 'agent:x-read', agentLabel: 'fixture-agent' };
  const ungrantedAgent: Principal = { kind: 'agent', grantScope: 'agent:x-no-grant', agentLabel: 'ungranted-fixture' };
  store.setGrant(agent.grantScope, 'x', 'x.read', {});
  store.setGrant(agent.grantScope, 'x', 'x.following', {});
  const gateway = new ConnectorGateway({
    store,
    drivers: [registration.driver],
    connection: registration.resolveConnection,
    authenticate: (actor) => actor === operatorActor ? { kind: 'operator' }
      : actor === agentActor ? agent : actor === ungrantedAgentActor ? ungrantedAgent : null,
  });

  // OAuth refresh may rotate tokens, but the existing connectedAt generation remains the binding.
  currentToken = { ...currentToken!, accessToken: 'fixture-x-access-token-2', refreshToken: 'fixture-x-refresh-token-rotated' };
  assert.equal((await registration.ensureConnection())?.generation, '1790000000123');
  assert.equal(provider.calls.length, 0, 'account bootstrap uses the injected metadata owner and makes no adapter request');

  const read = await gateway.invoke(operatorActor, 'x.timeline', { limit: 5 });
  assert.equal(read.status, 'completed');
  assert.equal(provider.calls.at(-1)?.token, 'fixture-x-access-token-2', 'reads use the latest token from the existing OAuth owner');
  assert.equal(provider.calls.at(-1)?.path, '/2/users/123456789/timelines/reverse_chronological');

  const agentRead = await gateway.invoke(agentActor, 'x.search', { query: 'lang:es fixture' });
  assert.equal(agentRead.status, 'completed');
  assert.deepEqual((agentRead as { result: unknown }).result, {
    posts: [], pagination: { nextCursor: undefined, resultCount: 0 }, warnings: [],
  });
  assert.equal(JSON.stringify(agentRead).includes('fixture-x-access-token'), false, 'the bearer never crosses the driver output projection');

  const callsBeforeMissingGrant = provider.calls.length;
  const tokenCallsBeforeMissingGrant = validTokenCalls;
  await expectCode(gateway.invoke(ungrantedAgentActor, 'x.timeline', { limit: 5 }), 'not_granted');
  assert.equal(provider.calls.length, callsBeforeMissingGrant, 'agent capability grants are enforced before provider I/O');
  assert.equal(validTokenCalls, tokenCallsBeforeMissingGrant, 'a missing grant does not trigger OAuth refresh');

  // OAuth scope checks happen before provider I/O, including the separate following capability.
  const callsBeforeScopeDenial = provider.calls.length;
  currentToken = { ...currentToken!, scope: 'users.read follows.read offline.access' };
  await expectCode(gateway.invoke(operatorActor, 'x.timeline', { limit: 5 }), 'scope_missing');
  currentToken = { ...currentToken!, scope: 'tweet.read users.read offline.access' };
  await expectCode(gateway.invoke(operatorActor, 'x.following', { limit: 1 }), 'scope_missing');
  assert.equal(provider.calls.length, callsBeforeScopeDenial, 'missing OAuth scopes are denied before X provider I/O');

  // An account reconnect during authorization invalidates the captured generation before transport.
  reconnectDuringValidToken = true;
  const callsBeforeReconnect = provider.calls.length;
  await expectCode(gateway.invoke(operatorActor, 'x.timeline', { limit: 5 }), 'connection_changed');
  assert.equal(provider.calls.length, callsBeforeReconnect, 'a new connection generation cannot reuse an old gateway binding');

  // A provider 429 is surfaced explicitly and recorded by the injected cooldown owner.
  currentToken = { ...currentToken!, scope: 'tweet.read users.read follows.read offline.access' };
  cooldownActive = false;
  provider.response = { status: 429, payload: {}, retryAfterMs: 30_000 };
  await assert.rejects(gateway.invoke(operatorActor, 'x.search', { query: 'rate-limited fixture' }), (error: unknown) => {
    return error instanceof ConnectorError && error.code === 'rate_limited' && error.detail.retryAfterMs === 30_000;
  });
  assert.deepEqual(recordedCooldowns, [30_000]);
  const callsBeforeCooldownBlock = provider.calls.length;
  const validCallsBeforeCooldownBlock = validTokenCalls;
  await expectCode(gateway.invoke(operatorActor, 'x.timeline', { limit: 5 }), 'rate_limited');
  assert.equal(provider.calls.length, callsBeforeCooldownBlock, 'active host cooldown blocks provider calls');
  assert.equal(validTokenCalls, validCallsBeforeCooldownBlock, 'active host cooldown blocks OAuth refresh before its I/O');

  // The production transport remains fixed-origin, redirect-failing, GET-only; this uses fake fetch.
  cooldownActive = false;
  let capturedRequest: Request | undefined;
  const fixedOriginTransport = new FetchXReadTransport(async (input, init) => {
    capturedRequest = new Request(input, init);
    return Response.json({ data: [], meta: { result_count: 0 } });
  });
  const transportRegistration = registerXReadConnector({
    currentToken: () => currentToken,
    validToken: async () => currentToken!,
    ensureAccountMetadata: async (token) => token,
    cooldown,
    transport: fixedOriginTransport,
  });
  const transportGateway = new ConnectorGateway({
    store,
    drivers: [transportRegistration.driver],
    connection: transportRegistration.resolveConnection,
    authenticate: (actor) => actor === operatorActor ? { kind: 'operator' } : null,
  });
  const safeRead = await transportGateway.invoke(operatorActor, 'x.timeline', { limit: 5 });
  assert.equal(safeRead.status, 'completed');
  assert.ok(capturedRequest);
  assert.equal(capturedRequest.method, 'GET');
  assert.equal(capturedRequest.url, 'https://api.x.com/2/users/123456789/timelines/reverse_chronological?max_results=5&tweet.fields=attachments%2Cauthor_id%2Cconversation_id%2Ccreated_at%2Centities%2Clang%2Cpublic_metrics%2Creferenced_tweets&expansions=author_id%2Cattachments.media_keys%2Creferenced_tweets.id%2Creferenced_tweets.id.author_id&user.fields=username%2Cname%2Cverified&media.fields=preview_image_url%2Ctype%2Curl%2Calt_text%2Cvariants%2Cduration_ms%2Cpublic_metrics');
  assert.equal(capturedRequest.redirect, 'error');
  assert.equal(capturedRequest.headers.get('authorization'), 'Bearer fixture-x-access-token-2');

  console.log('xReadHost: OAuth ownership, generation, scope filtering, host cooldown, and mount-ready registration passed');
} finally {
  store.close();
}
