import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConnectorStore } from '../src/features/external-apps/server/connectors/connectorStore';
import { ConnectorGateway } from '../src/features/external-apps/server/connectors/gateway';
import { GmailLegacyBridge } from '../src/features/external-apps/server/connectors/gmailLegacyBridge';
import { GmailConnectorDriver } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailDriver';
import type { PreparedGmailAction } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailAction';

process.env.GODS_EYE_VAULT_KEY ||= 'gmail-legacy-bridge-fixture-key';
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-gmail-legacy-'));
const store = new ConnectorStore(path.join(directory, 'connectors.sqlite'));
const actor = Object.freeze({ operator: true });
let connected = true;
let providerCalls = 0;
let connectionChecks = 0;
const connection = { accountId: 'operator@example.com', generation: 'fixture-generation',
  scopes: ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/gmail.compose'] };
const driver = new GmailConnectorDriver({
  async execute(action: PreparedGmailAction) {
    providerCalls += 1;
    return action.kind === 'send'
      ? { messageId: `message-${providerCalls}`, threadId: 'thread-1' }
      : { draftId: `draft-${providerCalls}` };
  },
});
const gateway = new ConnectorGateway({
  drivers: [driver], store,
  connection: () => connected ? connection : null,
  authenticate: (candidate) => candidate === actor ? { kind: 'operator' } : null,
});
const bridge = new GmailLegacyBridge(gateway, store, {
  ensureConnection: async () => { connectionChecks += 1; return connected ? connection : null; },
});

try {
  store.initializeCapability('gmail', 'gmail.send', true);
  store.initializeCapability('gmail', 'gmail.draft', true);
  const action = { kind: 'send' as const, to: ['reader@example.com'], text: 'Review before send' };
  const first = await bridge.propose(actor, 'send', action, 'manual-intent-1');
  assert.equal(first.httpStatus, 202);
  assert.equal(first.body.status, 'awaiting_approval');
  assert.equal(providerCalls, 0);
  const approvalId = first.body.approvalId;
  assert.deepEqual(await bridge.propose(actor, 'send', action, 'manual-intent-1'), first,
    'lost-response retry reuses the same durable approval');
  assert.equal(bridge.missionApprovalStatus(approvalId).status, 'pending');
  await assert.rejects(bridge.propose(actor, 'send', { ...action, text: 'changed' }, 'manual-intent-1'),
    /already used/);
  const review = gateway.getApproval(actor, approvalId);
  const approved = await gateway.decide(actor, approvalId, 'approve', review.previewDigest || undefined);
  assert.equal(approved.status, 'approved');
  assert.equal(providerCalls, 1);
  assert.deepEqual(bridge.outcome(approvalId, 'send').body,
    { ok: true, status: 'sent', approvalId, messageId: 'message-1', threadId: 'thread-1' });
  assert.deepEqual(bridge.missionApprovalStatus(approvalId),
    { status: 'approved', messageId: 'message-1', threadId: 'thread-1' });
  assert.equal((await bridge.propose(actor, 'send', action, 'manual-intent-1')).body.status, 'sent');
  assert.equal(providerCalls, 1, 'approved replay cannot issue a second Gmail write');

  const draft = await bridge.propose(actor, 'draft', { kind: 'draft', subject: 'Unfinished' }, 'draft-intent-1');
  assert.equal(draft.body.status, 'awaiting_approval');
  await gateway.decide(actor, draft.body.approvalId, 'deny');
  assert.equal(bridge.outcome(draft.body.approvalId, 'draft').body.status, 'denied');
  assert.equal(providerCalls, 1, 'denial cannot write a draft');

  connected = false;
  await assert.rejects(bridge.propose(actor, 'send', action, 'disconnected-intent'), /verification/);
  assert.equal(providerCalls, 1);
  const checksBeforeOff = connectionChecks;
  store.setGmailWritesEnabled(false);
  await assert.rejects(bridge.propose(actor, 'send', action, 'disabled-intent'), /disabled/);
  assert.throws(() => bridge.assertEnabled('send'), /disabled/);
  assert.equal(connectionChecks, checksBeforeOff, 'disabled send cannot refresh or inspect a provider connection');
  connected = true;
  const direct = await bridge.executeDirect(actor, 'send', action, 'direct-intent-1');
  assert.equal(direct.body.status, 'sent'); assert.equal(providerCalls, 2);
  assert.equal((await bridge.executeDirect(actor, 'send', action, 'direct-intent-1')).body.status, 'sent');
  assert.equal(providerCalls, 2, 'direct retries reconcile the receipt and never resend');
  await assert.rejects(bridge.executeDirect({}, 'send', action, 'foreign-direct-intent'), /trusted|operator/i);
  await assert.rejects(bridge.executeDirect(actor, 'send', { ...action, attachments: [{ filename: 'test.txt', data: 'dGVzdA==' }] }, 'direct-file-intent'), /reviewed path/);
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
}

console.log('Legacy Gmail callers share the durable approval authority and verified provider receipt.');
