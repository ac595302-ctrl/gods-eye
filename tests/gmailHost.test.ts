import assert from 'node:assert/strict';
import type { StoredOAuthToken } from '../src/features/external-apps/server/oauth/oauthTokenStore';
import { GmailConnectorHost } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailHost';
import { ConnectorError, ConnectorNoEffectError, type OperationContext } from '../src/features/external-apps/server/connectors/types';

const initial: StoredOAuthToken = {
  accessToken: 'token-one', connectedAt: 1790171000000,
  scope: 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly',
};
let current: StoredOAuthToken | undefined = { ...initial };
let rotateDuringValidToken = false;
let rotateDuringProfile = false;
let writeReady = true;
let providerWrites = 0;
let providerReads = 0;
let readReady = true;
let recordedReadRetryMs: number | undefined;
const host = new GmailConnectorHost({
  currentToken: () => current,
  validToken: async () => {
    if (!current) throw new Error('Disconnected.');
    const token = { ...current };
    if (rotateDuringValidToken) current = { ...token, connectedAt: token.connectedAt + 1 };
    return token;
  },
  resolveAccountEmail: async (token) => {
    if (rotateDuringProfile) current = { ...token, accessToken: 'different-token' };
    else current = { ...token, accountEmail: 'OWNER@EXAMPLE.COM' };
    return 'OWNER@EXAMPLE.COM';
  },
  assertWriteReady: () => { if (!writeReady) throw new Error('Gmail write cooldown.'); },
  assertReadReady: () => { if (!readReady) throw new Error('Gmail read cooldown.'); },
  recordReadRateLimit: (retryAfterMs) => { recordedReadRetryMs = retryAfterMs; },
  recordProviderError: () => undefined,
  readTransport: {
    async get(path, _params, accessToken) {
      assert.equal(path, '/gmail/v1/users/me/labels');
      assert.equal(accessToken, current?.accessToken);
      providerReads += 1;
      return { status: 200, payload: { labels: [{ id: 'Label_approved', name: 'Approved', type: 'user' }] } };
    },
  },
  fetchImpl: (async () => {
    providerWrites += 1;
    return new Response(JSON.stringify({ id: `message-${providerWrites}` }), { status: 200 });
  }) as typeof fetch,
});

assert.equal(host.connection(), null, 'an unknown account cannot be used for an approval');
assert.deepEqual(await host.ensureConnection(), {
  accountId: 'owner@example.com', generation: String(initial.connectedAt),
  scopes: ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/gmail.readonly'],
});
const connection = host.connection();
assert.ok(connection);
const context: OperationContext = {
  connection,
  assertCurrentConnection() {
    const next = host.connection();
    if (!next || next.accountId !== this.connection.accountId || next.generation !== this.connection.generation) {
      throw new Error('Connection changed.');
    }
  },
};
const send = host.driver.operations.find((operation) => operation.id === 'gmail.send');
assert.ok(send);
const labels = host.driver.operations.find((operation) => operation.id === 'gmail.labels.list');
assert.ok(labels, 'the host composes read and write under one Gmail connector identity');
assert.deepEqual(await labels.run(labels.input.parse({}), context), {
  labels: [{ id: 'Label_approved', name: 'Approved', type: 'user' }],
});
assert.equal(providerReads, 1);
readReady = false;
await assert.rejects(labels.run(labels.input.parse({}), context), (error: unknown) =>
  error instanceof ConnectorError && error.code === 'rate_limited');
assert.equal(providerReads, 1, 'read cooldown blocks a provider request');
readReady = true;
assert.equal(recordedReadRetryMs, undefined);
const action = send.input.parse({ to: ['recipient@example.com'], subject: 'A note', text: 'Reviewed content' });
assert.deepEqual(await send.run(action, context), { messageId: 'message-1' });

current = { ...current!, accessToken: 'refreshed-token' };
assert.deepEqual(await send.run(action, context), { messageId: 'message-2' },
  'token refresh under the same account generation preserves a pending approval');
assert.equal((await labels.run(labels.input.parse({}), context) as { labels: unknown[] }).labels.length, 1,
  'the read adapter follows the same account-bound refresh');
writeReady = false;
await assert.rejects(send.run(action, context), (error: unknown) => error instanceof ConnectorNoEffectError);
assert.equal(providerWrites, 2, 'cooldown refuses the write before the provider call');
writeReady = true;

rotateDuringProfile = true;
await assert.rejects(send.run(action, context), (error: unknown) => error instanceof ConnectorNoEffectError
  && error.code === 'connection_changed');
assert.equal(providerWrites, 2, 'a token replaced during profile lookup never receives a stale approved write');
rotateDuringProfile = false;
current = { ...initial, accountEmail: 'owner@example.com' };
rotateDuringProfile = true;
await assert.rejects(labels.run(labels.input.parse({}), context), (error: unknown) =>
  error instanceof ConnectorError && error.code === 'connection_changed');
assert.equal(providerReads, 2, 'a token replaced during profile lookup never receives a stale read');
rotateDuringProfile = false;
current = { ...initial, accountEmail: 'owner@example.com' };
rotateDuringValidToken = true;
await assert.rejects(send.run(action, context), (error: unknown) => error instanceof ConnectorNoEffectError
  && error.code === 'connection_changed');
assert.equal(providerWrites, 2, 'a reconnect during token resolution never receives a stale approved write');
await assert.rejects(labels.run(labels.input.parse({}), context), (error: unknown) =>
  error instanceof ConnectorError && error.code === 'connection_changed');
assert.equal(providerReads, 2, 'a reconnect during token resolution never reads under the old connection');

console.log('gmailHost: profile bootstrap, token refresh, cooldown and reconnect binding passed');
