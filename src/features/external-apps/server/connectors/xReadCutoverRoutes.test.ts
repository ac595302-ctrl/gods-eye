import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import express, { type Express, type RequestHandler } from 'express';
import type { Server } from 'node:http';
import type { StoredOAuthToken } from '../oauth/oauthTokenStore';
import { ConnectorStore } from './connectorStore';
import { DurableXReadCooldownOwner } from './xReadCooldown';
import { ConnectorGateway } from './gateway';
import { ConnectorError } from './types';
import { registerXReadConnector } from './xReadHost';
import { registerXLegacyReadRoutes } from './xLegacyReadRoutes';
import { type XReadTransport, type XTransportResponse } from './drivers/x/xTransport';

process.env.GODS_EYE_VAULT_KEY ||= 'x-read-cutover-route-test-key-only';

class FakeXReadTransport implements XReadTransport {
  readonly calls: Array<{ path: string; params: URLSearchParams; token: string }> = [];
  response: XTransportResponse = { status: 200, payload: { data: [], meta: { result_count: 0 } } };
  afterCall?: () => void;

  async get(path: string, params: URLSearchParams, accessToken: string) {
    this.calls.push({ path, params: new URLSearchParams(params), token: accessToken });
    const response = this.response;
    this.afterCall?.();
    return response;
  }
}

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-x-read-cutover-'));
const databasePath = path.join(directory, 'connectors.sqlite');
const provider = new FakeXReadTransport();
const accessToken = 'fixture-x-read-access-token';
const token: StoredOAuthToken = {
  accessToken,
  refreshToken: 'fixture-x-refresh-token',
  expiresAt: Date.now() + 60 * 60_000,
  connectedAt: 1_790_000_000_123,
  scope: 'tweet.read users.read follows.read offline.access',
  accountId: '123456789',
  username: 'fixture_x',
};
let activeToken: StoredOAuthToken | undefined = token;
let now = 1_800_000_000_000;
let store = new ConnectorStore(databasePath);
let activeServer: Server | undefined;

function cooldownOwner(currentStore: ConnectorStore) {
  return new DurableXReadCooldownOwner(currentStore, () => now);
}

function makeGateway(currentStore: ConnectorStore, access: ReturnType<typeof cooldownOwner>) {
  const registration = registerXReadConnector({
    currentToken: () => activeToken,
    validToken: async () => {
      if (!activeToken) throw new ConnectorError('not_connected', 'X is not connected.');
      return activeToken;
    },
    ensureAccountMetadata: async (value) => value,
    cooldown: access,
    transport: provider,
  });
  const operator = {};
  const gateway = new ConnectorGateway({
    store: currentStore,
    drivers: [registration.driver],
    connection: registration.resolveConnection,
    authenticate: (actor) => actor === operator ? { kind: 'operator' } : null,
  });
  return { gateway, operator };
}

function createLegacyApp(gateway: ConnectorGateway, operator: object) {
  const app: Express = express();
  const requireSensitiveRead: RequestHandler = (_request, _response, next) => next();
  registerXLegacyReadRoutes(app, {
    requireSensitiveRead,
    handlers: {
      events: async (request) => {
        const result = await gateway.invoke(operator, 'x.timeline', {
          limit: Number(request.query.limit || 5),
          ...(typeof request.query.paginationToken === 'string' ? { paginationToken: request.query.paginationToken } : {}),
        });
        if (result.status !== 'completed') throw new ConnectorError('invalid_output', 'Read operation unexpectedly required approval.');
        return result.result;
      },
      following: async (request) => {
        const result = await gateway.invoke(operator, 'x.following', { limit: Number(request.query.limit || 1) });
        if (result.status !== 'completed') throw new ConnectorError('invalid_output', 'Read operation unexpectedly required approval.');
        return result.result;
      },
      search: async (request) => {
        const result = await gateway.invoke(operator, 'x.search', { query: String(request.query.query || 'fixture') });
        if (result.status !== 'completed') throw new ConnectorError('invalid_output', 'Read operation unexpectedly required approval.');
        return result.result;
      },
    },
  });
  return app;
}

async function listen(app: Express) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
}

async function close(server: Server) {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

async function get(baseUrl: string, route: string) {
  const response = await fetch(`${baseUrl}${route}`);
  return { status: response.status, retryAfter: response.headers.get('retry-after'), body: await response.json() as Record<string, unknown> };
}

try {
  store.initializeCapability('x', 'x.read', false);
  store.initializeCapability('x', 'x.following', false);
  let access = cooldownOwner(store);
  access.assertReady();
  assert.throws(() => access.assertEnabled('x.read'), (error: unknown) => error instanceof ConnectorError && error.code === 'capability_disabled');
  let { gateway, operator } = makeGateway(store, access);
  let appServer = await listen(createLegacyApp(gateway, operator));
  activeServer = appServer.server;

  for (const route of [
    '/api/integrations/x/events',
    '/api/integrations/x/following',
    '/api/integrations/x/search?query=fixture',
  ]) {
    assert.equal((await get(appServer.baseUrl, route)).status, 403, `${route} is default-off`);
  }
  assert.equal(provider.calls.length, 0, 'legacy reads make no provider request while disabled');

  store.setXReadsEnabled(true);
  assert.equal((await get(appServer.baseUrl, '/api/integrations/x/events')).status, 200);
  assert.equal(provider.calls.length, 1);

  provider.response = { status: 429, payload: { title: 'rate limited' }, retryAfterMs: 60_000 };
  const throttled = await get(appServer.baseUrl, '/api/integrations/x/events');
  assert.equal(throttled.status, 429, 'legacy routes preserve the provider 429 status');
  assert.equal(throttled.retryAfter, '60');
  assert.equal(store.getXReadCooldownUntil(), now + 60_000, 'provider cooldown is durably recorded');
  const callsAfter429 = provider.calls.length;
  assert.equal((await get(appServer.baseUrl, '/api/integrations/x/following')).status, 429);
  assert.equal(provider.calls.length, callsAfter429, 'legacy following observes the shared cooldown');

  await assert.rejects(gateway.invoke(operator, 'x.search', { query: 'fixture' }),
    (error: unknown) => error instanceof ConnectorError && error.code === 'rate_limited');
  assert.equal(provider.calls.length, callsAfter429, 'gateway reads observe the same cooldown as legacy routes');

  await close(appServer.server);
  activeServer = undefined;
  store.close();
  store = new ConnectorStore(databasePath);
  access = cooldownOwner(store);
  assert.equal(store.isCapabilityEnabled('x', 'x.read'), true, 'operator setting survives a store restart');
  assert.equal(store.getXReadCooldownUntil(), now + 60_000, 'cooldown survives a store restart');
  ({ gateway, operator } = makeGateway(store, access));
  appServer = await listen(createLegacyApp(gateway, operator));
  activeServer = appServer.server;
  assert.equal((await get(appServer.baseUrl, '/api/integrations/x/search?query=fixture')).status, 429);
  await assert.rejects(gateway.invoke(operator, 'x.timeline', { limit: 5 }),
    (error: unknown) => error instanceof ConnectorError && error.code === 'rate_limited');
  assert.equal(provider.calls.length, callsAfter429, 'neither read path reaches X after restart during cooldown');

  now += 60_001;
  provider.response = { status: 200, payload: { data: [], meta: { result_count: 0 } } };
  assert.equal((await get(appServer.baseUrl, '/api/integrations/x/following')).status, 200);
  const gatewayRead = await gateway.invoke(operator, 'x.search', { query: 'fixture' });
  assert.equal(gatewayRead.status, 'completed');
  assert.equal(provider.calls.length, callsAfter429 + 2, 'both owners resume after the durable cooldown expires');

  activeToken = undefined;
  assert.equal((await get(appServer.baseUrl, '/api/integrations/x/events')).status, 401,
    'legacy routes preserve the reconnect-required status when OAuth is disconnected');
  activeToken = token;

  provider.afterCall = () => { activeToken = { ...token, connectedAt: token.connectedAt + 1 }; };
  const changed = await get(appServer.baseUrl, '/api/integrations/x/events?mode=home');
  provider.afterCall = undefined;
  assert.equal(changed.status, 409, 'an OAuth reconnect during an in-flight gateway read suppresses the stale result');
  assert.equal(changed.body.code, 'connection_changed');
  activeToken = token;

  await close(appServer.server);
  activeServer = undefined;
  console.log('xReadCutoverRoutes: default-off legacy gates, shared gateway cooldown, provider 429, and restart persistence passed');
} finally {
  if (typeof activeServer !== 'undefined' && activeServer.listening) await close(activeServer);
  try { store.close(); } catch { /* Already closed during the restart fixture. */ }
  fs.rmSync(directory, { recursive: true, force: true });
}
