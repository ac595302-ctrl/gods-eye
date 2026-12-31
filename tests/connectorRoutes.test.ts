import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import express, { type Request, type RequestHandler } from 'express';
import { ConnectorStore } from '../src/features/external-apps/server/connectors/connectorStore';
import { FakeConnectorDriver } from '../src/features/external-apps/server/connectors/drivers/fake/fakeDriver';
import { GmailConnectorDriver } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailDriver';
import type { PreparedGmailAction } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailAction';
import { ConnectorGateway } from '../src/features/external-apps/server/connectors/gateway';
import { registerConnectorRoutes } from '../src/features/external-apps/server/connectors/routes';
import type { OperationContext } from '../src/features/external-apps/server/connectors/types';
import type { AttestedXEvidence } from '../src/features/external-apps/server/connectors/attestedXEvidence';
import type { AttestedGmailEvidence } from '../src/features/external-apps/server/connectors/attestedGmailEvidence';

process.env.GODS_EYE_VAULT_KEY ||= 'connector-routes-test-key-only';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-connector-routes-'));
const store = new ConnectorStore(path.join(directory, 'connectors.sqlite'));
const driver = new FakeConnectorDriver();
const gmailExecutions: string[] = [];
const gmailDriver = new GmailConnectorDriver({
  async execute(action: PreparedGmailAction, context: OperationContext) {
    context.assertCurrentConnection();
    gmailExecutions.push(action.attachments[0]?.data || '');
    return { messageId: `fixture-gmail-${gmailExecutions.length}` };
  },
});
store.setCapabilityEnabled('fake', 'fake.read', true);
store.setCapabilityEnabled('fake', 'fake.write', true);
store.setCapabilityEnabled('gmail', 'gmail.send', true);
store.initializeCapability('x', 'x.read', false);
store.initializeCapability('x', 'x.following', false);
store.setGrant('agent:fixture', 'fake', 'fake.read', {});
store.setGrant('agent:fixture', 'fake', 'fake.write', {});

let routeNow = new Date();
let xConnectionChecks = 0;
let xConnectionAvailable = true;
let redditScopes = ['read', 'identity', 'mysubreddits', 'history'];

const gateway = new ConnectorGateway({
  drivers: [driver, gmailDriver], store,
  connection: connectorId => connectorId === 'reddit' ? { accountId: 'reddit-fixture', generation: 'reddit-generation', scopes: redditScopes } : ({ accountId: 'fixture-account', generation: 'fixture-connection-1',
    scopes: ['fake.read', 'fake.write', 'https://www.googleapis.com/auth/gmail.send'] }),
  now: () => routeNow,
  authenticate: (actor) => {
    const req = actor as Request;
    if (typeof req?.get !== 'function') return null;
    const role = req.get('x-fixture-role');
    if (role === 'operator') return { kind: 'operator' };
    if (role === 'agent') return { kind: 'agent', grantScope: 'agent:fixture' };
    if (role === 'other-agent') return { kind: 'agent', grantScope: 'agent:other' };
    return null;
  },
});
const gmailEvidenceCalls: string[] = [];
const attestedGmailEvidence = {
  async preview(_actor: unknown, messageId: unknown) {
    gmailEvidenceCalls.push(`preview:${messageId}`);
    return { preview: { connectorId: 'gmail', remoteId: messageId, selectedText: 'provider text', previewDigest: 'a'.repeat(64) }, previewToken: 'gmail-sealed-token' };
  },
  save(_actor: unknown, token: unknown, digest: unknown) {
    gmailEvidenceCalls.push(`save:${token}:${digest}`);
    return { state: 'created', sourceId: 'owned-source', automaticReaderIntelProjection: false };
  },
} as unknown as AttestedGmailEvidence;
const xEvidenceCalls: string[] = [];
const attestedXEvidence = {
  async preview(_actor: unknown, postId: unknown) {
    xEvidenceCalls.push(`preview:${postId}`);
    return { preview: { connectorId: 'x', remoteId: postId, selectedText: 'provider text', previewDigest: 'b'.repeat(64) }, previewToken: 'sealed-token' };
  },
  save(_actor: unknown, token: unknown, digest: unknown) {
    xEvidenceCalls.push(`save:${token}:${digest}`);
    return { state: 'created', sourceId: 'x-source', canonicalObjectsCreated: 0, canonicalRelationsCreated: 0 };
  },
} as unknown as AttestedXEvidence;

const requireConnectorAccess: RequestHandler = (req, res, next) => {
  if (!req.get('x-fixture-role')) { res.status(401).json({ error: 'Fixture authentication required.' }); return; }
  next();
};
const requireOperatorMutation: RequestHandler = (req, res, next) => {
  if (req.get('x-fixture-role') !== 'operator' || req.get('x-fixture-csrf') !== 'fixture-valid') {
    res.status(403).json({ error: 'Operator mutation boundary required.' });
    return;
  }
  next();
};

const app = express();
app.use(express.json({ limit: '1mb' }));
registerConnectorRoutes(app, {
  gateway,
  store,
  ensureXConnection: async () => {
    xConnectionChecks += 1;
    assert.equal(store.isCapabilityEnabled('x', 'x.read'), false,
      'X stays disabled until read-only account verification has completed');
    if (!xConnectionAvailable) return null;
    return { connectorId: 'x', accountId: 'fixture-x-account', generation: 'fixture-x-generation', scopes: ['tweet.read', 'users.read', 'follows.read'] };
  },
  requireConnectorRead: requireConnectorAccess,
  requireConnectorMutation: requireConnectorAccess,
  requireOperatorMutation,
  attestedGmailEvidence,
  attestedXEvidence,
});
const server = app.listen(0, '127.0.0.1');

try {
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const call = async (route: string, role: string, options: { method?: string; body?: unknown; csrf?: boolean } = {}) => {
    const response = await fetch(`${baseUrl}${route}`, {
      method: options.method || 'GET',
      headers: {
        'x-fixture-role': role,
        ...(options.csrf ? { 'x-fixture-csrf': 'fixture-valid' } : {}),
        ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    return { status: response.status, cacheControl: response.headers.get('cache-control'), body: await response.json() as Record<string, unknown> };
  };

  const unauthenticated = await fetch(`${baseUrl}/api/connectors/approvals/approval_00000000-0000-0000-0000-000000000000/status`);
  assert.equal(unauthenticated.status, 401);
  assert.equal(unauthenticated.headers.get('cache-control'), 'no-store');

  const redditSettings = '/api/connectors/settings/reddit/read';
  assert.deepEqual((await call(redditSettings, 'operator')).body, { readEnabled: false, profileEnabled: false, subscriptionsEnabled: false, savedEnabled: false });
  assert.equal((await call(redditSettings, 'agent')).status, 401);
  assert.equal((await call(redditSettings, 'operator', { method: 'PATCH', body: { readEnabled: true } })).status, 403);
  assert.equal((await call(redditSettings, 'operator', { method: 'PATCH', csrf: true, body: { readEnabled: true, unexpected: true } })).status, 400);
  assert.deepEqual((await call(redditSettings, 'operator', { method: 'PATCH', csrf: true, body: { readEnabled: true } })).body, { readEnabled: true, profileEnabled: false, subscriptionsEnabled: false, savedEnabled: false });
  assert.deepEqual((await call(redditSettings, 'operator', { method: 'PATCH', csrf: true, body: { readEnabled: true, subscriptionsEnabled: true, savedEnabled: true } })).body, { readEnabled: true, profileEnabled: false, subscriptionsEnabled: true, savedEnabled: true });
  assert.deepEqual((await call(redditSettings, 'operator', { method: 'PATCH', csrf: true, body: { readEnabled: false } })).body, { readEnabled: false, profileEnabled: false, subscriptionsEnabled: false, savedEnabled: false });
  redditScopes = ['read'];
  assert.equal((await call(redditSettings, 'operator', { method: 'PATCH', csrf: true, body: { readEnabled: true, savedEnabled: true } })).status, 403);
  assert.equal(store.isCapabilityEnabled('reddit', 'reddit.read'), false, 'missing private scopes cannot partially enable the atomic switch');

  const evidenceItem = { connectorId: 'gmail', accountId: 'operator@example.test', remoteId: 'message-fixture', text: 'forged' };
  assert.equal((await fetch(`${baseUrl}/api/connectors/evidence/preview`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-role': 'operator' },
    body: JSON.stringify({ item: evidenceItem, retention: '30_days' }),
  })).status, 404, 'the browser-supplied evidence route is retired, not left as a dormant bypass');
  assert.equal((await call('/api/connectors/evidence/gmail/preview', 'agent', {
    method: 'POST', body: { messageId: 'message-fixture', retention: '30_days' },
  })).status, 401, 'agent credentials cannot preview or save evidence');
  const evidencePreview = await call('/api/connectors/evidence/gmail/preview', 'operator', {
    method: 'POST', body: { messageId: 'message-fixture', retention: '30_days' },
  });
  assert.equal(evidencePreview.status, 200);
  assert.equal(evidencePreview.cacheControl, 'no-store');
  assert.deepEqual(gmailEvidenceCalls, ['preview:message-fixture']);
  assert.equal((await call('/api/connectors/evidence/gmail/preview', 'operator', {
    method: 'POST', body: { messageId: 'message-fixture', retention: '30_days', item: evidenceItem },
  })).status, 400, 'client-supplied Gmail fields are rejected');
  assert.equal((await call('/api/connectors/evidence/gmail/save', 'operator', {
    method: 'POST', body: { previewToken: 'gmail-sealed-token', previewDigest: 'a'.repeat(64), confirmed: true },
  })).status, 403, 'save requires the host mutation/CSRF guard');
  const evidenceSaved = await call('/api/connectors/evidence/gmail/save', 'operator', {
    method: 'POST', csrf: true,
    body: { previewToken: 'gmail-sealed-token', previewDigest: 'a'.repeat(64), confirmed: true },
  });
  assert.equal(evidenceSaved.status, 201);
  assert.equal(evidenceSaved.body.automaticReaderIntelProjection, false);
  assert.equal(gmailEvidenceCalls.at(-1), `save:gmail-sealed-token:${'a'.repeat(64)}`);
  assert.equal((await call('/api/connectors/evidence/gmail/save', 'operator', {
    method: 'POST', csrf: true, body: { previewToken: 'gmail-sealed-token', previewDigest: 'a'.repeat(64), confirmed: true, text: 'forged' },
  })).status, 400, 'no browser-supplied Gmail text reaches save');
  assert.equal((await call('/api/connectors/evidence/x/preview', 'agent', {
    method: 'POST', body: { postId: '123456789', retention: '30_days' },
  })).status, 401);
  assert.equal((await call('/api/connectors/evidence/x/preview', 'operator', {
    method: 'POST', body: { postId: '123456789', retention: '30_days', text: 'forged' },
  })).status, 400);
  const xPreview = await call('/api/connectors/evidence/x/preview', 'operator', {
    method: 'POST', body: { postId: '123456789', retention: '30_days' },
  });
  assert.equal(xPreview.status, 200);
  assert.equal(xPreview.cacheControl, 'no-store');
  assert.deepEqual(xEvidenceCalls, ['preview:123456789']);
  assert.equal((await call('/api/connectors/evidence/x/save', 'operator', {
    method: 'POST', body: { previewToken: 'sealed-token', previewDigest: 'b'.repeat(64), confirmed: true },
  })).status, 403, 'X evidence save requires the operator CSRF guard');
  assert.equal((await call('/api/connectors/evidence/x/save', 'operator', {
    method: 'POST', csrf: true, body: { previewToken: 'sealed-token', previewDigest: 'b'.repeat(64), confirmed: true, text: 'forged' },
  })).status, 400, 'no client-supplied X content is accepted at save');
  assert.equal((await call('/api/connectors/evidence/x/save', 'operator', {
    method: 'POST', csrf: true, body: { previewToken: 'sealed-token', previewDigest: 'b'.repeat(64), confirmed: true },
  })).status, 201);
  assert.equal(xEvidenceCalls.length, 2);

  store.initializeCapability('gmail', 'gmail.send', false);
  assert.equal(store.isCapabilityEnabled('gmail', 'gmail.send'), true, 'startup initialization preserves an operator switch');
  assert.equal((await call('/api/connectors/settings/gmail', 'agent')).status, 401);
  assert.deepEqual((await call('/api/connectors/settings/gmail', 'operator')).body,
    { sendEnabled: true, draftEnabled: false });
  assert.equal((await call('/api/connectors/settings/gmail', 'operator', {
    method: 'PATCH', body: { enabled: false },
  })).status, 403, 'switch mutation requires the local operator CSRF guard');
  assert.equal((await call('/api/connectors/settings/gmail', 'agent', {
    method: 'PATCH', body: { enabled: false }, csrf: true,
  })).status, 403);
  assert.equal((await call('/api/connectors/settings/gmail', 'operator', {
    method: 'PATCH', body: { enabled: false, bypassApproval: true }, csrf: true,
  })).status, 400);
  assert.deepEqual((await call('/api/connectors/settings/gmail', 'operator', {
    method: 'PATCH', body: { enabled: false }, csrf: true,
  })).body, { sendEnabled: false, draftEnabled: false });
  assert.equal((await call('/api/connectors/invoke', 'operator', {
    method: 'POST', body: { operationId: 'gmail.send', input: { to: ['x@example.com'], text: 'No bypass' }, requestKey: 'disabled-gmail' },
  })).status, 403, 'off disables proposals rather than sending without approval');
  assert.deepEqual((await call('/api/connectors/settings/gmail', 'operator', {
    method: 'PATCH', body: { enabled: true }, csrf: true,
  })).body, { sendEnabled: true, draftEnabled: true });

  assert.deepEqual((await call('/api/connectors/settings/x/read', 'operator')).body,
    { readEnabled: false, followingEnabled: false }, 'X reads are default-off');
  assert.equal((await call('/api/connectors/settings/x/read', 'agent')).status, 401);
  assert.equal((await call('/api/connectors/settings/x/read', 'operator', {
    method: 'PATCH', body: { enabled: true },
  })).status, 403, 'X activation requires the local operator CSRF guard');
  xConnectionAvailable = false;
  assert.equal((await call('/api/connectors/settings/x/read', 'operator', {
    method: 'PATCH', body: { enabled: true }, csrf: true,
  })).status, 401, 'failed account verification must leave X reads disabled');
  assert.deepEqual((await call('/api/connectors/settings/x/read', 'operator')).body,
    { readEnabled: false, followingEnabled: false });
  xConnectionAvailable = true;
  assert.deepEqual((await call('/api/connectors/settings/x/read', 'operator', {
    method: 'PATCH', body: { enabled: true }, csrf: true,
  })).body, { readEnabled: true, followingEnabled: true });
  assert.equal(xConnectionChecks, 2, 'provider/account resolution only occurs during explicit activation');
  assert.deepEqual((await call('/api/connectors/settings/x/read', 'operator')).body,
    { readEnabled: true, followingEnabled: true });
  assert.deepEqual((await call('/api/connectors/settings/x/read', 'operator', {
    method: 'PATCH', body: { enabled: false }, csrf: true,
  })).body, { readEnabled: false, followingEnabled: false });
  assert.equal(xConnectionChecks, 2, 'disabling X reads never triggers provider resolution');

  assert.equal((await call('/api/connectors/agent-keys', 'agent')).status, 401);
  assert.equal((await call('/api/connectors/agent-keys', 'operator')).status, 200);
  assert.equal((await call('/api/connectors/agent-keys', 'operator')).cacheControl, 'no-store');
  assert.equal((await call('/api/connectors/agent-keys', 'operator', {
    method: 'POST', body: { grantScope: 'agent:fixture', label: 'Fixture agent' },
  })).status, 403, 'key creation requires the operator mutation guard');
  assert.equal((await call('/api/connectors/agent-keys', 'agent', {
    method: 'POST', body: { grantScope: 'agent:fixture', label: 'Fixture agent' }, csrf: true,
  })).status, 403);
  assert.equal((await call('/api/connectors/agent-keys', 'operator', {
    method: 'POST', body: { grantScope: 'agent:fixture', label: 'Fixture agent', extra: true }, csrf: true,
  })).status, 400);
  const createdKey = await call('/api/connectors/agent-keys', 'operator', {
    method: 'POST', body: { grantScope: 'agent:fixture', label: 'Fixture agent' }, csrf: true,
  });
  assert.equal(createdKey.status, 201);
  assert.equal(createdKey.cacheControl, 'no-store');
  const credential = createdKey.body.credential;
  const key = createdKey.body.key as { id: string };
  assert.equal(typeof credential, 'string');
  assert.ok(key?.id);
  assert.equal(store.authenticateAgentKey(credential as string)?.kind, 'agent');
  const listedKeys = await call('/api/connectors/agent-keys', 'operator');
  assert.equal(JSON.stringify(listedKeys.body).includes(credential as string), false, 'list responses never repeat a credential');
  assert.equal((await call(`/api/connectors/agent-keys/${key.id}/revoke`, 'agent', {
    method: 'POST', body: {}, csrf: true,
  })).status, 403);
  assert.equal((await call(`/api/connectors/agent-keys/${key.id}/revoke`, 'operator', {
    method: 'POST', body: {}, csrf: true,
  })).status, 200);
  assert.equal(store.authenticateAgentKey(credential as string), null);
  assert.equal((await call(`/api/connectors/agent-keys/${key.id}/revoke`, 'operator', {
    method: 'POST', body: {}, csrf: true,
  })).status, 404);

  // The route derives identity from the trusted request, never from a submitted principal field.
  const read = await call('/api/connectors/invoke', 'agent', {
    method: 'POST', body: { operationId: 'fake.search', input: { query: 'hello' }, principal: { kind: 'operator' } },
  });
  assert.equal(read.status, 400, 'caller-supplied principal fields are rejected');
  const permittedRead = await call('/api/connectors/invoke', 'agent', {
    method: 'POST', body: { operationId: 'fake.search', input: { query: 'hello' } },
  });
  assert.equal(permittedRead.status, 200);
  assert.deepEqual(permittedRead.body.result, { count: 1 });
  assert.equal(JSON.stringify(permittedRead.body).includes('private-thread-1'), false);

  const proposal = await call('/api/connectors/invoke', 'agent', {
    method: 'POST', body: { operationId: 'fake.send', input: { body: 'private draft', credential: 'private token' }, requestKey: 'fixture-stable-key' },
  });
  assert.equal(proposal.status, 202);
  assert.equal(proposal.cacheControl, 'no-store');
  const approvalId = proposal.body.approvalId;
  assert.ok(typeof approvalId === 'string');
  const secondProposal = await call('/api/connectors/invoke', 'agent', {
    method: 'POST', body: { operationId: 'fake.send', input: { body: 'second private draft', credential: 'second private token' }, requestKey: 'second-stable-key' },
  });
  assert.equal(secondProposal.status, 202);
  const secondApprovalId = secondProposal.body.approvalId;
  assert.ok(typeof secondApprovalId === 'string');
  assert.equal((await call('/api/connectors/approvals', 'agent')).status, 401, 'agents cannot enumerate the operator inbox');
  assert.equal((await call('/api/connectors/approvals?limit=0', 'operator')).status, 400);
  const firstPage = await call('/api/connectors/approvals?limit=1', 'operator');
  assert.equal(firstPage.status, 200);
  assert.equal(firstPage.body.total, 2);
  assert.equal((firstPage.body.items as unknown[]).length, 1);
  assert.equal(JSON.stringify(firstPage.body).includes('private draft'), false, 'inbox summaries do not decrypt drafts');
  const secondPage = await call(`/api/connectors/approvals?limit=1&afterId=${firstPage.body.nextCursor}`, 'operator');
  assert.equal(secondPage.status, 200);
  assert.deepEqual(new Set([...(firstPage.body.items as Array<{ id: string }>).map((item) => item.id),
    ...(secondPage.body.items as Array<{ id: string }>).map((item) => item.id)]), new Set([approvalId, secondApprovalId]));
  assert.equal(secondPage.body.nextCursor, null);
  assert.equal((await call('/api/connectors/approvals?afterId=approval_00000000-0000-0000-0000-000000000000', 'operator')).status, 400);
  const replay = await call('/api/connectors/invoke', 'agent', {
    method: 'POST', body: { operationId: 'fake.send', input: { credential: 'private token', body: 'private draft' }, requestKey: 'fixture-stable-key' },
  });
  assert.equal(replay.body.approvalId, approvalId);
  assert.equal((await call(`/api/connectors/approvals/${approvalId}/status`, 'agent')).body.status, 'pending');
  assert.equal((await call(`/api/connectors/approvals/${approvalId}/status`, 'other-agent')).status, 404);
  assert.equal((await call(`/api/connectors/approvals/${approvalId}`, 'agent')).status, 401);
  const review = await call(`/api/connectors/approvals/${approvalId}`, 'operator');
  assert.equal(review.status, 200);
  assert.equal(review.cacheControl, 'no-store', 'private approval previews must not be cached');
  assert.equal(JSON.stringify(review.body).includes('private token'), false);
  const digest = review.body.previewDigest;
  assert.ok(typeof digest === 'string');

  assert.equal((await call(`/api/connectors/approvals/${approvalId}/decide`, 'agent', {
    method: 'POST', body: { decision: 'approve', previewDigest: digest },
  })).status, 403);
  assert.equal((await call(`/api/connectors/approvals/${approvalId}/decide`, 'operator', {
    method: 'POST', body: { decision: 'approve', previewDigest: digest },
  })).status, 403);
  assert.equal((await call(`/api/connectors/approvals/${approvalId}/decide`, 'operator', {
    method: 'POST', csrf: true, body: { decision: 'approve' },
  })).status, 400);
  assert.equal((await call(`/api/connectors/approvals/${approvalId}/decide`, 'operator', {
    method: 'POST', csrf: true, body: { decision: 'approve', previewDigest: '0'.repeat(64) },
  })).status, 409);

  const edited = await call(`/api/connectors/approvals/${approvalId}/decide`, 'operator', {
    method: 'POST', csrf: true,
    body: { decision: 'approve', previewDigest: digest, editedInput: { body: 'edited draft', credential: 'edited token' } },
  });
  assert.equal(edited.status, 202);
  assert.equal(driver.calls.filter((item) => item.operationId === 'fake.send').length, 0);
  assert.equal((await call(`/api/connectors/approvals/${approvalId}/decide`, 'operator', {
    method: 'POST', csrf: true, body: { decision: 'approve', previewDigest: digest },
  })).status, 409);
  const editedDigest = edited.body.previewDigest;
  assert.ok(typeof editedDigest === 'string' && editedDigest !== digest);
  const approved = await call(`/api/connectors/approvals/${approvalId}/decide`, 'operator', {
    method: 'POST', csrf: true, body: { decision: 'approve', previewDigest: editedDigest },
  });
  assert.equal(approved.status, 200);
  assert.equal(approved.body.status, 'approved');
  const remainingInbox = await call('/api/connectors/approvals', 'operator');
  assert.equal(remainingInbox.body.total, 1);
  assert.equal((remainingInbox.body.items as Array<{ id: string }>)[0].id, secondApprovalId);
  assert.equal(driver.calls.filter((item) => item.operationId === 'fake.send').length, 1);
  assert.equal((await call(`/api/connectors/approvals/${approvalId}/status`, 'agent')).body.status, 'approved');
  const postApprovalReplay = await call('/api/connectors/invoke', 'agent', {
    method: 'POST', body: { operationId: 'fake.send', input: { body: 'private draft', credential: 'private token' }, requestKey: 'fixture-stable-key' },
  });
  assert.equal(postApprovalReplay.body.status, 'approval_replay');
  assert.equal(driver.calls.filter((item) => item.operationId === 'fake.send').length, 1);
  assert.equal(JSON.stringify(postApprovalReplay.body).includes('private'), false);

  const attachmentBytes = Buffer.from('binary route fixture, not JSON');
  const attachmentBase64 = attachmentBytes.toString('base64');
  const attachmentProposal = await call('/api/connectors/invoke', 'operator', {
    method: 'POST', body: {
      operationId: 'gmail.send',
      requestKey: 'route-attachment-proposal',
      input: { to: ['recipient@example.test'], text: 'Attachment review', attachments: [
        { filename: 'safe fixture.txt', contentType: 'text/plain', data: attachmentBase64 },
      ] },
    },
  });
  assert.equal(attachmentProposal.status, 202);
  assert.equal(JSON.stringify(attachmentProposal.body).includes(attachmentBase64), false, 'proposal JSON never returns attachment bytes');
  const attachmentApprovalId = attachmentProposal.body.approvalId as string;
  const binaryPath = `/api/connectors/approvals/${attachmentApprovalId}/attachments/0`;
  const agentAttachment = await fetch(`${baseUrl}${binaryPath}`, { headers: { 'x-fixture-role': 'agent' } });
  assert.equal(agentAttachment.status, 401, 'agent identity cannot download approval attachments');
  assert.equal(agentAttachment.headers.get('cache-control'), 'no-store');
  const attachmentResponse = await fetch(`${baseUrl}${binaryPath}`, { headers: { 'x-fixture-role': 'operator' } });
  assert.equal(attachmentResponse.status, 200);
  assert.equal(attachmentResponse.headers.get('cache-control'), 'no-store');
  assert.equal(attachmentResponse.headers.get('content-type'), 'application/octet-stream');
  assert.match(attachmentResponse.headers.get('content-disposition') || '', /^attachment;/i);
  assert.equal(attachmentResponse.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(attachmentResponse.headers.get('x-connector-attachment-size'), String(attachmentBytes.length));
  assert.equal(attachmentResponse.headers.get('x-connector-attachment-sha256')?.length, 64);
  assert.equal(Buffer.from(await attachmentResponse.arrayBuffer()).toString(), attachmentBytes.toString());
  const attachmentReview = await call(`/api/connectors/approvals/${attachmentApprovalId}`, 'operator');
  const gmailDigest = attachmentReview.body.previewDigest as string;
  const metadata = (attachmentReview.body.preview as { action: { attachments: Array<{ sha256: string }> } }).action.attachments[0];
  assert.equal((await call(`/api/connectors/approvals/${attachmentApprovalId}/decide`, 'operator', {
    method: 'POST', csrf: true, body: { decision: 'approve', previewDigest: gmailDigest },
  })).status, 400, 'missing per-attachment review is rejected');
  assert.equal((await call(`/api/connectors/approvals/${attachmentApprovalId}/decide`, 'operator', {
    method: 'POST', csrf: true,
    body: { decision: 'approve', previewDigest: gmailDigest, reviewedAttachments: [{ index: 0, sha256: '0'.repeat(64) }] },
  })).status, 400, 'mismatched per-attachment review is rejected');
  assert.equal(gmailExecutions.length, 0, 'no provider execution occurs before valid review');
  const attachmentApproved = await call(`/api/connectors/approvals/${attachmentApprovalId}/decide`, 'operator', {
    method: 'POST', csrf: true,
    body: { decision: 'approve', previewDigest: gmailDigest, reviewedAttachments: [{ index: 0, sha256: metadata.sha256 }] },
  });
  assert.equal(attachmentApproved.status, 200);
  assert.equal(attachmentApproved.body.status, 'approved');
  assert.deepEqual(gmailExecutions, [attachmentBase64]);
  assert.equal((await call(`/api/connectors/approvals/${attachmentApprovalId}/decide`, 'operator', {
    method: 'POST', csrf: true,
    body: { decision: 'approve', previewDigest: gmailDigest, reviewedAttachments: [{ index: 0, sha256: metadata.sha256 }] },
  })).body.status, 'approved');
  assert.equal(gmailExecutions.length, 1, 'replay does not send twice');

  const expiredAttachmentProposal = await call('/api/connectors/invoke', 'operator', {
    method: 'POST', body: {
      operationId: 'gmail.send', requestKey: 'route-expiring-attachment',
      input: { to: ['recipient@example.test'], text: 'Expires', attachments: [
        { filename: 'expires.bin', data: attachmentBase64 },
      ] },
    },
  });
  const expiredAttachmentId = expiredAttachmentProposal.body.approvalId as string;
  routeNow = new Date(routeNow.getTime() + 31 * 60 * 1000);
  const expiredDownload = await fetch(`${baseUrl}/api/connectors/approvals/${expiredAttachmentId}/attachments/0`, {
    headers: { 'x-fixture-role': 'operator' },
  });
  assert.equal(expiredDownload.status, 409, 'expired approval bytes cannot be downloaded');
  assert.equal(expiredDownload.headers.get('cache-control'), 'no-store');
  routeNow = new Date(routeNow.getTime() - 31 * 60 * 1000);
} finally {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
}

console.log('Connector HTTP route boundaries passed.');
