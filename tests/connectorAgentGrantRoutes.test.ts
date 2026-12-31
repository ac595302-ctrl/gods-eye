import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import Database from 'better-sqlite3';
import express, { type RequestHandler } from 'express';
import type { Server } from 'node:http';
import { ConnectorStore } from '../src/features/external-apps/server/connectors/connectorStore';
import { GmailConnectorDriver } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailDriver';
import { ConnectorGateway } from '../src/features/external-apps/server/connectors/gateway';
import { registerConnectorRoutes } from '../src/features/external-apps/server/connectors/routes';
import { ConnectorError, type Principal } from '../src/features/external-apps/server/connectors/types';

process.env.GODS_EYE_VAULT_KEY ||= 'connector-agent-grants-route-test-key';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-agent-grants-routes-'));
const databasePath = path.join(directory, 'connectors.sqlite');
const store = new ConnectorStore(databasePath);
const principals = new WeakMap<object, Principal>();
let providerWriteCalls = 0;
const gmailDriver = new GmailConnectorDriver({
  execute: async () => {
    providerWriteCalls += 1;
    return { messageId: 'fixture-message' };
  },
});
const gateway = new ConnectorGateway({
  drivers: [gmailDriver],
  store,
  connection: (connectorId) => connectorId === 'gmail' ? {
    accountId: 'fixture-account',
    generation: 'fixture-generation',
    scopes: [
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/gmail.compose',
    ],
  } : null,
  authenticate: (actor) => typeof actor === 'string' ? store.authenticateAgentKey(actor)
    : actor && typeof actor === 'object' ? principals.get(actor) || null : null,
});
let activeServer: Server | undefined;

const requireConnectorRead: RequestHandler = (req, res, next) => {
  const actor = req.header('x-test-actor');
  if (actor === 'operator') principals.set(req, { kind: 'operator' });
  else if (actor === 'agent') principals.set(req, { kind: 'agent', grantScope: 'agent:route-test' });
  else return res.status(401).json({ error: 'Authentication required.' });
  next();
};

const requireOperatorMutation: RequestHandler = (req, res, next) => {
  if (req.header('x-test-actor') !== 'operator') return res.status(403).json({ error: 'Operator required.' });
  if (req.header('x-test-csrf') !== 'valid') return res.status(403).json({ error: 'CSRF check failed.' });
  principals.set(req, { kind: 'operator' });
  next();
};

async function listen() {
  const app = express();
  app.use(express.json());
  registerConnectorRoutes(app, {
    gateway,
    store,
    requireConnectorRead,
    requireConnectorMutation: requireOperatorMutation,
    requireOperatorMutation,
    ensureXConnection: async () => null,
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
}

async function close(server: Server) {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

async function request(
  baseUrl: string,
  method: 'GET' | 'PUT' | 'DELETE',
  route: string,
  options: { actor?: 'operator' | 'agent'; csrf?: boolean; body?: unknown } = {},
) {
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      ...(options.actor ? { 'x-test-actor': options.actor } : {}),
      ...(options.csrf ? { 'x-test-csrf': 'valid' } : {}),
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const rawBody = await response.text();
  return {
    status: response.status,
    cacheControl: response.headers.get('cache-control'),
    body: rawBody ? JSON.parse(rawBody) as Record<string, any> : undefined,
    rawBody,
  };
}

try {
  const { server, baseUrl } = await listen();
  activeServer = server;

  const grantScope = 'agent:mail-assistant';
  const key = store.createAgentKey(grantScope, 'Mail assistant');
  const grantBody = {
    grantScope,
    connectorId: 'gmail',
    capabilityId: 'gmail.read',
    constraints: { allowedLabelIds: ['Label_Private'] },
  };
  const url = '/api/connectors/agent-grants';

  assert.equal((await request(baseUrl, 'GET', `${url}?grantScope=${encodeURIComponent(grantScope)}`)).status, 401,
    'grant listing requires an authenticated operator');
  assert.equal((await request(baseUrl, 'GET', `${url}?grantScope=${encodeURIComponent(grantScope)}`, { actor: 'agent' })).status, 401,
    'a valid agent identity cannot use the operator grant-management route');
  assert.equal((await request(baseUrl, 'GET', `${url}?grantScope=operator`, { actor: 'operator' })).status, 400,
    'only agent scopes are accepted');
  assert.equal((await request(baseUrl, 'GET', `${url}?grantScope=${encodeURIComponent(grantScope)}&other=x`, { actor: 'operator' })).status, 400,
    'unknown query parameters are rejected');
  assert.equal((await request(baseUrl, 'PUT', url, { actor: 'operator', body: grantBody })).status, 403,
    'grant mutation requires the host CSRF guard');

  for (const invalid of [
    { ...grantBody, grantScope: 'operator' },
    { ...grantBody, capabilityId: 'gmail.send' },
    { ...grantBody, capabilityId: 'gmail.admin' },
    { ...grantBody, connectorId: 'fake', capabilityId: 'fake.read' },
    { ...grantBody, constraints: { allowedLabelIds: ['INBOX'] } },
    { ...grantBody, constraints: { allowedLabelIds: ['Label_Private', 'Label_Private'] } },
    { ...grantBody, constraints: { allowedLabelIds: Array.from({ length: 17 }, (_, index) => `Label_${index}`) } },
    { ...grantBody, constraints: { allowedLabelIds: ['Label_Private'], token: 'not-allowed' } },
    { ...grantBody, unexpected: true },
    { ...grantBody, connectorId: 'x', capabilityId: 'x.read', constraints: { arbitrary: true } },
  ]) {
    assert.equal((await request(baseUrl, 'PUT', url, { actor: 'operator', csrf: true, body: invalid })).status, 400,
      `invalid grant request must be rejected: ${JSON.stringify(invalid)}`);
  }

  const created = await request(baseUrl, 'PUT', url, { actor: 'operator', csrf: true, body: grantBody });
  assert.equal(created.status, 200);
  assert.deepEqual(created.body?.grant, grantBody);
  assert.equal(created.rawBody.includes(key.credential), false, 'responses never include agent credentials');

  const listed = await request(baseUrl, 'GET', `${url}?grantScope=${encodeURIComponent(grantScope)}`, { actor: 'operator' });
  assert.equal(listed.status, 200);
  assert.equal(listed.cacheControl, 'no-store');
  assert.deepEqual(listed.body, { grants: [grantBody] });
  assert.equal(listed.rawBody.includes(key.credential), false, 'grant listing never includes an agent credential');

  const inspection = new Database(databasePath, { readonly: true });
  const stored = inspection.prepare(`
    SELECT constraints_json FROM connector_grants
    WHERE grant_scope = ? AND connector_id = ? AND capability = ?
  `).get(grantScope, 'gmail', 'gmail.read') as { constraints_json: string };
  inspection.close();
  assert.equal(stored.constraints_json.includes('Label_Private'), false, 'grant constraints remain encrypted at rest');

  const updatedBody = { ...grantBody, constraints: { allowedLabelIds: ['Label_Research'] } };
  assert.equal((await request(baseUrl, 'PUT', url, { actor: 'operator', csrf: true, body: updatedBody })).status, 200,
    'PUT updates an existing grant');
  assert.deepEqual(store.getGrant(grantScope, 'gmail', 'gmail.read'), updatedBody.constraints);

  const xGrant = {
    grantScope,
    connectorId: 'x',
    capabilityId: 'x.read',
    constraints: {},
  };
  assert.equal((await request(baseUrl, 'PUT', url, { actor: 'operator', csrf: true, body: xGrant })).status, 200,
    'read-only X capabilities accept only an empty constraint set');

  const sendInput = { kind: 'send', to: ['reader@example.test'], subject: 'Review before send', text: 'Approval-gated test.' };
  const draftInput = { kind: 'draft', subject: 'Review before draft', text: 'Approval-gated test.' };
  store.setGmailWritesEnabled(true);
  await assert.rejects(gateway.invoke(key.credential, 'gmail.send', sendInput, 'no-grant-send'),
    (error: unknown) => error instanceof ConnectorError && error.code === 'not_granted',
    'writes remain default-deny until the matching capability is explicitly granted');

  const sendGrant = { grantScope, connectorId: 'gmail', capabilityId: 'gmail.send', constraints: {} };
  const draftGrant = { grantScope, connectorId: 'gmail', capabilityId: 'gmail.draft', constraints: {} };
  assert.equal((await request(baseUrl, 'PUT', url, { actor: 'operator', csrf: true, body: sendGrant })).status, 200,
    'approval-gated send grants accept only empty constraints');
  assert.equal((await request(baseUrl, 'PUT', url, { actor: 'operator', csrf: true, body: draftGrant })).status, 200,
    'approval-gated draft grants accept only empty constraints');
  assert.equal((await request(baseUrl, 'PUT', url, {
    actor: 'operator', csrf: true, body: { ...sendGrant, constraints: { allowedLabelIds: ['Label_Private'] } },
  })).status, 400, 'Gmail label selectors are not accepted for write grants');

  const sendProposal = await gateway.invoke(key.credential, 'gmail.send', sendInput, 'agent-write-send');
  assert.equal(sendProposal.status, 'pending_approval', 'a granted send creates an operator-reviewable proposal');
  const draftProposal = await gateway.invoke(key.credential, 'gmail.draft', draftInput, 'agent-write-draft');
  assert.equal(draftProposal.status, 'pending_approval', 'a granted draft creates an operator-reviewable proposal');
  assert.equal(providerWriteCalls, 0, 'agent write grants cannot bypass operator approval or call the provider');

  const both = await request(baseUrl, 'GET', `${url}?grantScope=${encodeURIComponent(grantScope)}`, { actor: 'operator' });
  assert.deepEqual(both.body?.grants, [updatedBody, sendGrant, draftGrant, xGrant]);

  const readGrantIdentity = { grantScope, connectorId: 'gmail', capabilityId: 'gmail.read' };
  assert.equal((await request(baseUrl, 'DELETE', url, {
    actor: 'operator', csrf: true, body: { ...readGrantIdentity, constraints: updatedBody.constraints },
  })).status, 400, 'DELETE accepts only the identity fields, never constraint payloads');
  const deleted = await request(baseUrl, 'DELETE', url, { actor: 'operator', csrf: true, body: readGrantIdentity });
  assert.equal(deleted.status, 200);
  assert.deepEqual(deleted.body, { removed: true, grantScope, connectorId: 'gmail', capabilityId: 'gmail.read' });
  assert.equal((await request(baseUrl, 'DELETE', url, { actor: 'operator', csrf: true, body: readGrantIdentity })).status, 404);
  assert.deepEqual((await request(baseUrl, 'GET', `${url}?grantScope=${encodeURIComponent(grantScope)}`, { actor: 'operator' })).body?.grants,
    [sendGrant, draftGrant, xGrant]);

  const legacyScope = 'agent:legacy';
  store.setGrant(legacyScope, 'gmail', 'gmail.read', { obsoleteSelector: 'private-value' });
  const invalidStoredList = await request(baseUrl, 'GET', `${url}?grantScope=${encodeURIComponent(legacyScope)}`, { actor: 'operator' });
  assert.equal(invalidStoredList.status, 502, 'malformed stored grants fail closed on listing');
  assert.equal(invalidStoredList.rawBody.includes('private-value'), false, 'invalid stored constraints never leak in errors');
  const revokedLegacy = await request(baseUrl, 'DELETE', url, {
    actor: 'operator', csrf: true,
    body: { grantScope: legacyScope, connectorId: 'gmail', capabilityId: 'gmail.read' },
  });
  assert.equal(revokedLegacy.status, 200, 'identity-only DELETE can revoke malformed legacy grants');
  assert.equal(store.getGrant(legacyScope, 'gmail', 'gmail.read'), null);

  const audit = store.listAudit().filter((event) => event.operationId.startsWith('agent-grants.'));
  assert.equal(audit.filter((event) => event.outcome === 'grant_set').length, 5);
  assert.equal(audit.filter((event) => event.outcome === 'grant_removed').length, 2);
  assert.equal(JSON.stringify(audit).includes(grantScope), false, 'audit records identify scopes only by a one-way hash');
  assert.equal(JSON.stringify(audit).includes('Label_Private'), false, 'audit records never contain constraints');
  assert.equal(JSON.stringify(audit).includes(key.credential), false, 'audit records never contain credentials');

  await close(server);
  activeServer = undefined;
  console.log('connectorAgentGrantRoutes: operator/CSRF gates, bounded read grants, encryption, safe responses and audit passed');
} finally {
  if (activeServer?.listening) await close(activeServer);
  try { store.close(); } catch { /* Preserve the original test failure. */ }
  fs.rmSync(directory, { recursive: true, force: true });
}
