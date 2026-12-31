import assert from 'node:assert/strict';
import { createExternalAppsClient, ExternalAppsClientError } from '../src/features/external-apps/ui/client';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const credential = `gek_v1.${'a'.repeat(32)}.${'b'.repeat(43)}`;
const key = {
  id: 'a'.repeat(32), grantScope: 'agent:research', label: 'Research agent',
  createdAt: '2026-09-25T12:00:00.000Z', revokedAt: null,
};
const calls: Array<{ url: string; init?: RequestInit }> = [];
const responses = [
  jsonResponse({ keys: [{ ...key, credential: 'must-not-escape-list-parser' }] }),
  jsonResponse({ credential, key }, 201),
  jsonResponse({ revoked: true, keyId: key.id }),
  jsonResponse({ grantScope: 'agent:research', grants: [{
    connectorId: 'gmail', capabilityId: 'gmail.read', constraints: { allowedLabelIds: ['Label_news'] },
  }] }),
  jsonResponse({ saved: true }),
  jsonResponse({ removed: true }),
];
const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
  calls.push({ url: String(input), init });
  const response = responses.shift();
  if (!response) throw new Error('Unexpected agent access API request.');
  return response;
};

const client = createExternalAppsClient(fetcher);
const keys = await client.listAgentKeys();
assert.deepEqual(keys, [key], 'key listing exposes summaries only, even if a response contains an unexpected credential field');
assert.equal(JSON.stringify(keys).includes(credential), false);
assert.equal(JSON.stringify(keys).includes('must-not-escape-list-parser'), false);

const created = await client.createAgentKey({ grantScope: 'agent:research', label: 'Research agent' });
assert.equal(created.credential, credential);
assert.deepEqual(created.key, key);
await client.revokeAgentKey(key.id);

const grants = await client.listAgentGrants('agent:research');
assert.deepEqual(grants, [{ grantScope: 'agent:research', connectorId: 'gmail', capabilityId: 'gmail.read', constraints: { allowedLabelIds: ['Label_news'] } }]);
const grantInput = {
  grantScope: 'agent:research', connectorId: 'gmail', capabilityId: 'gmail.read',
  constraints: { allowedLabelIds: ['Label_news'] },
};
await client.putAgentGrant(grantInput);
await client.deleteAgentGrant(grantInput);

assert.deepEqual(calls.map((call) => call.url), [
  '/api/connectors/agent-keys',
  '/api/connectors/agent-keys',
  `/api/connectors/agent-keys/${key.id}/revoke`,
  '/api/connectors/agent-grants?grantScope=agent%3Aresearch',
  '/api/connectors/agent-grants',
  '/api/connectors/agent-grants',
]);
assert.deepEqual(calls.map((call) => call.init?.method), [undefined, 'POST', 'POST', undefined, 'PUT', 'DELETE']);
assert.deepEqual(JSON.parse(String(calls[1]?.init?.body)), { grantScope: 'agent:research', label: 'Research agent' });
assert.deepEqual(JSON.parse(String(calls[2]?.init?.body)), {});
assert.deepEqual(JSON.parse(String(calls[4]?.init?.body)), grantInput);
assert.deepEqual(JSON.parse(String(calls[5]?.init?.body)), {
  grantScope: 'agent:research', connectorId: 'gmail', capabilityId: 'gmail.read',
}, 'DELETE sends only the grant identity and never sends decrypted constraints');
for (const call of calls) {
  assert.equal(call.init?.credentials, 'same-origin');
  assert.equal(call.init?.cache, 'no-store', 'agent-key responses are never cached');
}
assert.equal(calls[1]?.init?.body?.toString().includes(credential), false, 'the one-time secret is never echoed back in a request');

const callCount = calls.length;
await assert.rejects(client.createAgentKey({ grantScope: 'operator', label: 'Invalid scope' }),
  (error: unknown) => error instanceof ExternalAppsClientError);
assert.equal(calls.length, callCount, 'invalid scopes are rejected before network access');

console.log('External Apps agent-key and grant client follows the no-store API contract and returns one-time secrets only from creation.');
