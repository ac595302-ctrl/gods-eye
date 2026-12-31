import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { Request } from 'express';
import { ConnectorStore } from '../src/features/external-apps/server/connectors/connectorStore';
import { authenticateConnectorAgentRequest } from '../src/features/external-apps/server/connectors/agentRequestAuth';
import { ConnectorGateway } from '../src/features/external-apps/server/connectors/gateway';
import { FakeConnectorDriver } from '../src/features/external-apps/server/connectors/drivers/fake/fakeDriver';
import { ConnectorError } from '../src/features/external-apps/server/connectors/types';

process.env.GODS_EYE_VAULT_KEY ||= 'connector-agent-keys-test-key';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-connector-agent-keys-'));
const databasePath = path.join(directory, 'connectors.sqlite');

try {
  let store = new ConnectorStore(databasePath);
  assert.throws(() => store.createAgentKey('', 'agent'), /grant scope/);
  assert.throws(() => store.createAgentKey('operator', 'agent'), /grant scope/);
  assert.throws(() => store.createAgentKey('agent:test', '\nunsafe'), /label/);

  const first = store.createAgentKey('agent:default', ' Mail assistant ');
  const second = store.createAgentKey('agent:research', 'Research agent');
  assert.equal(first.key.label, 'Mail assistant');
  assert.deepEqual(store.authenticateAgentKey(first.credential), {
    kind: 'agent', grantScope: 'agent:default', agentLabel: 'Mail assistant',
  });
  assert.deepEqual(store.authenticateAgentKey(second.credential), {
    kind: 'agent', grantScope: 'agent:research', agentLabel: 'Research agent',
  });
  const wrongSecret = `${first.credential.slice(0, -1)}${first.credential.endsWith('A') ? 'B' : 'A'}`;
  assert.equal(store.authenticateAgentKey(wrongSecret), null);
  assert.equal(store.authenticateAgentKey(first.credential + ' '), null);
  assert.equal(store.authenticateAgentKey('Bearer ' + first.credential), null);
  assert.equal(store.authenticateAgentKey('gek_v1.' + '0'.repeat(32) + '.' + 'A'.repeat(43)), null);
  assert.equal(JSON.stringify(store.listAgentKeys()).includes(first.credential), false);
  assert.equal('credential' in store.listAgentKeys()[0], false);
  assert.throws(() => store.listAgentKeys(101), /page size/);
  store.close();

  const inspect = new Database(databasePath, { readonly: true });
  const rows = inspect.prepare('SELECT key_digest, grant_scope FROM connector_agent_keys ORDER BY grant_scope')
    .all() as Array<{ key_digest: string; grant_scope: string }>;
  assert.equal(rows.length, 2);
  assert.match(rows[0].key_digest, /^[0-9a-f]{64}$/);
  assert.equal(rows.some((row) => row.key_digest.includes(first.credential)), false);
  inspect.close();
  assert.equal(fs.readFileSync(databasePath).includes(Buffer.from(first.credential)), false,
    'the SQLite database must never contain the plaintext credential');

  store = new ConnectorStore(databasePath);
  assert.equal(store.authenticateAgentKey(first.credential)?.kind, 'agent', 'authentication survives restart');
  assert.equal(store.revokeAgentKey(first.key.id), true);
  assert.equal(store.revokeAgentKey(first.key.id), false);
  assert.equal(store.authenticateAgentKey(first.credential), null);
  assert.equal(store.authenticateAgentKey(second.credential)?.kind, 'agent', 'revoking one key preserves other keys');
  const agentRequest = (remoteAddress: string, headers: Record<string, string>) => ({
    socket: { remoteAddress }, headers,
  }) as unknown as Request;
  assert.deepEqual(authenticateConnectorAgentRequest(agentRequest('127.0.0.1', {
    host: '127.0.0.1:3000', authorization: `Bearer ${second.credential}`,
  }), store), { kind: 'agent', grantScope: 'agent:research', agentLabel: 'Research agent' });
  assert.equal(authenticateConnectorAgentRequest(agentRequest('203.0.113.20', {
    host: '127.0.0.1:3000', authorization: `Bearer ${second.credential}`,
    'x-forwarded-for': '127.0.0.1', 'x-forwarded-proto': 'https',
  }), store), null, 'forwarded headers cannot forge the transport boundary');
  assert.equal(authenticateConnectorAgentRequest(agentRequest('127.0.0.1', {
    host: 'attacker.example', authorization: `Bearer ${second.credential}`,
  }), store), null, 'a loopback socket alone does not trust a hostile Host');
  assert.equal(authenticateConnectorAgentRequest(agentRequest('127.0.0.1', {
    host: '127.0.0.1:3000', authorization: `Bearer ${second.credential}`, origin: 'https://attacker.example',
  }), store), null, 'browser-origin requests cannot use agent keys');
  assert.equal(authenticateConnectorAgentRequest(agentRequest('127.0.0.1', {
    host: '127.0.0.1:3000', authorization: second.credential,
  }), store), null, 'credentials require the dedicated Bearer header');

  const inFlight = store.createAgentKey('agent:inflight', 'Temporary reader');
  const driver = new FakeConnectorDriver();
  const gateway = new ConnectorGateway({
    drivers: [driver], store,
    connection: () => ({ accountId: 'fixture-account', generation: 'fixture-generation', scopes: ['fake.read'] }),
    authenticate: (actor) => typeof actor === 'string' ? store.authenticateAgentKey(actor) : null,
  });
  store.setCapabilityEnabled('fake', 'fake.read', true);
  await assert.rejects(gateway.invoke(inFlight.credential, 'fake.search', { query: 'no grant' }),
    (error: unknown) => error instanceof ConnectorError && error.code === 'not_granted');
  store.setGrant('agent:inflight', 'fake', 'fake.read');
  assert.deepEqual(await gateway.invoke(inFlight.credential, 'fake.search', { query: 'granted' }), {
    status: 'completed', operationId: 'fake.search', result: { count: 1 },
  });
  driver.readDelayMs = 20;
  const pendingRead = gateway.invoke(inFlight.credential, 'fake.search', { query: 'revoked in flight' });
  assert.equal(store.revokeAgentKey(inFlight.key.id), true);
  await assert.rejects(pendingRead,
    (error: unknown) => error instanceof ConnectorError && error.code === 'not_authorized');
  store.close();

  store = new ConnectorStore(databasePath);
  assert.equal(store.authenticateAgentKey(first.credential), null, 'revocation survives restart');
  assert.equal(store.authenticateAgentKey(inFlight.credential), null, 'in-flight revocation survives restart');
  assert.equal(store.listAgentKeys().find((key) => key.id === first.key.id)?.revokedAt !== null, true);
  assert.deepEqual(store.authenticateAgentKey(second.credential), {
    kind: 'agent', grantScope: 'agent:research', agentLabel: 'Research agent',
  });
  store.close();
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}

console.log('Connector agent keys remain hashed, scoped and revocable across restart.');
