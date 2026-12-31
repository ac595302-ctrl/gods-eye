import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { ConnectorStore } from '../src/features/external-apps/server/connectors/connectorStore';
import { ConnectorGateway } from '../src/features/external-apps/server/connectors/gateway';
import { FakeConnectorDriver } from '../src/features/external-apps/server/connectors/drivers/fake/fakeDriver';
import { ConnectorRateLimiter } from '../src/features/external-apps/server/connectors/rateLimit';
import { ConnectorError } from '../src/features/external-apps/server/connectors/types';
import type { Principal, ProviderConnectionSnapshot } from '../src/features/external-apps/server/connectors/types';

process.env.GODS_EYE_VAULT_KEY ||= 'connector-gateway-test-key-only';

const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-connector-gateway-'));
const databasePath = path.join(tempDirectory, 'connectors.sqlite');
const retention = { approvalPayloadRetentionMs: 7 * 24 * 60 * 60 * 1000, auditRetentionMs: 7 * 24 * 60 * 60 * 1000 };
const driver = new FakeConnectorDriver();
const agent: Principal = { kind: 'agent', grantScope: 'agent:test', agentLabel: 'test-agent', runId: 'run-test' };
const restartedAgent = Object.freeze({ actor: 'same-grant-new-run' });
const otherAgent = Object.freeze({ actor: 'different-grant' });
const trustedOperator = Object.freeze({ subject: 'operator:test' });
const attackerActor = Object.freeze({ kind: 'operator', subject: 'untrusted' });
let activeConnection: ProviderConnectionSnapshot | null = { accountId: 'gmail-account-A', generation: 'generation-1', scopes: [] };
// The store runs startup expiry against wall time before the injected test clock
// is available. Seed the test clock from wall time so this restart case remains
// deterministic after the historical fixture date has passed.
let nowMs = Date.now();
let store = new ConnectorStore(databasePath, retention);

const makeGateway = (rateLimiter?: ConnectorRateLimiter) => new ConnectorGateway({
  drivers: [driver],
  store,
  connection: () => activeConnection,
  authenticate: (actor) => actor === trustedOperator ? { kind: 'operator' }
    : actor === agent ? agent
      : actor === restartedAgent ? { kind: 'agent', grantScope: agent.grantScope, agentLabel: 'restarted-agent', runId: 'new-run' }
        : actor === otherAgent ? { kind: 'agent', grantScope: 'agent:other' }
        : null,
  ...(rateLimiter ? { rateLimiter } : {}),
  now: () => new Date(nowMs),
  rateLimitNow: () => nowMs,
});
let gateway = makeGateway();

function setScopes(...scopes: string[]) {
  activeConnection = activeConnection
    ? { ...activeConnection, scopes }
    : { accountId: 'gmail-account-A', generation: 'generation-1', scopes };
}

function setReadReady() {
  setScopes('fake.read', 'fake.write');
  store.setCapabilityEnabled('fake', 'fake.read', true, new Date(nowMs).toISOString());
}

function setWriteReady() {
  setScopes('fake.read', 'fake.write');
  store.setCapabilityEnabled('fake', 'fake.write', true, new Date(nowMs).toISOString());
}

async function expectConnectorError(promise: Promise<unknown>, code: ConnectorError['code']) {
  await assert.rejects(promise, (error: unknown) => error instanceof ConnectorError && error.code === code);
}

function expectSyncConnectorError(run: () => unknown, code: ConnectorError['code']) {
  assert.throws(run, (error: unknown) => error instanceof ConnectorError && error.code === code);
}

function approve(approvalId: string, editedInput?: unknown) {
  const digest = gateway.getApproval(trustedOperator, approvalId).previewDigest;
  assert.ok(digest);
  return gateway.decide(trustedOperator, approvalId, 'approve', digest, editedInput);
}

try {
  store.setGrant(agent.grantScope, 'fake', 'fake.read', {});
  // Provider scopes, disabled-by-default app switch, and agent grant are independent gates.
  await expectConnectorError(gateway.invoke({ kind: 'operator' }, 'fake.search', { query: 'forged-operator' }), 'not_authorized');
  await expectConnectorError(gateway.invoke({ ...agent }, 'fake.search', { query: 'forged-agent' }), 'not_authorized');
  await expectConnectorError(gateway.invoke(trustedOperator, 'fake.search', { query: 'scope-check' }), 'scope_missing');
  setScopes('fake.read');
  await expectConnectorError(gateway.invoke(trustedOperator, 'fake.search', { query: 'switch-default-off' }), 'capability_disabled');
  store.setCapabilityEnabled('fake', 'fake.read', false, new Date(nowMs).toISOString());
  await expectConnectorError(gateway.invoke(trustedOperator, 'fake.search', { query: 'switch-off' }), 'capability_disabled');
  store.setCapabilityEnabled('fake', 'fake.read', true, new Date(nowMs).toISOString());
  store.removeGrant(agent.grantScope, 'fake', 'fake.read');
  await expectConnectorError(gateway.invoke(agent, 'fake.search', { query: 'grant-check' }), 'not_granted');
  store.setGrant(agent.grantScope, 'fake', 'fake.read', {});

  // Schema validation and the agent projection are enforced independently.
  await expectConnectorError(gateway.invoke(trustedOperator, 'fake.search', { query: 17 }), 'invalid_input');
  await expectConnectorError(gateway.invoke(trustedOperator, 'fake.search', { query: 'ok', extra: true }), 'invalid_input');
  const operatorRead = await gateway.invoke(trustedOperator, 'fake.search', { query: 'operator-read' });
  assert.deepEqual(operatorRead, {
    status: 'completed', operationId: 'fake.search',
    result: { count: 1, privateThreadIds: ['private-thread-1'] },
  });
  const agentRead = await gateway.invoke(agent, 'fake.search', { query: 'agent-read' });
  assert.deepEqual(agentRead, { status: 'completed', operationId: 'fake.search', result: { count: 1 } });
  assert.equal(JSON.stringify(agentRead).includes('private-thread-1'), false);
  await expectConnectorError(gateway.invoke(agent, 'fake.unbounded-input', { payload: 'x'.repeat(512 * 1024) }), 'invalid_input');
  assert.equal(driver.calls.some((call) => call.operationId === 'fake.unbounded-input'), false);
  assert.equal((await gateway.invoke(agent, 'fake.unbounded-input', { payload: 'small' })).status, 'completed');
  assert.equal((await gateway.invoke(agent, 'fake.large-input', { payload: 'x'.repeat(600 * 1024) })).status, 'completed');
  await expectConnectorError(gateway.invoke(agent, 'fake.large-input', { payload: 'x'.repeat(1024 * 1024) }), 'invalid_input');
  assert.throws(() => store.setGrant(agent.grantScope, 'fake', 'fake.read', { allowedLabels: ['x'.repeat(17_000)] }), /size limit/);
  driver.readDelayMs = 10;
  const pendingRevokedRead = gateway.invoke(agent, 'fake.search', { query: 'in-flight-revocation' });
  store.removeGrant(agent.grantScope, 'fake', 'fake.read');
  await expectConnectorError(pendingRevokedRead, 'not_granted');
  store.setGrant(agent.grantScope, 'fake', 'fake.read', {});
  const pendingReconnectRead = gateway.invoke(agent, 'fake.search', { query: 'in-flight-reconnect' });
  activeConnection = { accountId: 'gmail-account-B', generation: 'generation-2', scopes: ['fake.read', 'fake.write'] };
  await expectConnectorError(pendingReconnectRead, 'connection_changed');
  activeConnection = { accountId: 'gmail-account-A', generation: 'generation-1', scopes: ['fake.read', 'fake.write'] };
  driver.readDelayMs = 0;

  // An agent's output must be restricted by the grant as well as by the input filter.
  store.setGrant(agent.grantScope, 'fake', 'fake.read', { allowedLabels: ['label:approved'] });
  const scopedRead = await gateway.invoke(agent, 'fake.list-scoped', {});
  assert.deepEqual(scopedRead, { status: 'completed', operationId: 'fake.list-scoped', result: { items: [{ id: 'approved-message' }] } });
  assert.equal(JSON.stringify(scopedRead).includes('private-message'), false);
  store.setGrant(agent.grantScope, 'fake', 'fake.read', {});
  await expectConnectorError(gateway.invoke(agent, 'fake.list-scoped', {}), 'unsupported_constraint');

  driver.reportResult = { items: Array.from({ length: 101 }, (_, index) => `item-${index}`) };
  await expectConnectorError(gateway.invoke(agent, 'fake.report', {}), 'invalid_output');
  driver.reportResult = { items: ['x'.repeat(17_000)] };
  await expectConnectorError(gateway.invoke(agent, 'fake.report', {}), 'invalid_output');
  driver.reportResult = { items: ['small'] };
  const badOutput = await gateway.invoke(trustedOperator, 'fake.invalid-output', { value: 'ok' }).catch((error: unknown) => error);
  assert.ok(badOutput instanceof ConnectorError);
  assert.equal(badOutput.code, 'invalid_output');

  // Agent constraints fail closed for missing handlers, unsupported keys, and malformed values.
  store.setGrant(agent.grantScope, 'fake', 'fake.read', { querySuffix: 'label:approved' });
  const constrained = await gateway.invoke(agent, 'fake.search', { query: 'from:example.test' });
  assert.equal(constrained.status, 'completed');
  assert.deepEqual(driver.calls.filter((call) => call.operationId === 'fake.search').at(-1), {
    operationId: 'fake.search',
    input: { query: 'from:example.test label:approved' },
    accountId: 'gmail-account-A',
    generation: 'generation-1',
  });
  store.setGrant(agent.grantScope, 'fake', 'fake.read', { evilConstraint: 'must-not-be-ignored' });
  await expectConnectorError(gateway.invoke(agent, 'fake.search', { query: 'unsupported-key' }), 'unsupported_constraint');
  store.setGrant(agent.grantScope, 'fake', 'fake.read', { querySuffix: '' });
  await expectConnectorError(gateway.invoke(agent, 'fake.search', { query: 'bad-constraint-value' }), 'unsupported_constraint');
  store.setGrant(agent.grantScope, 'fake', 'fake.read', {});

  setWriteReady();
  store.setGrant(agent.grantScope, 'fake', 'fake.write', { ignored: 'a sensitive grant value' });
  await expectConnectorError(gateway.invoke(agent, 'fake.send', { body: 'body', credential: 'secret' }, 'unsupported-write-grant'), 'unsupported_constraint');
  const grantDb = new Database(databasePath, { readonly: true });
  const encryptedGrant = grantDb.prepare('SELECT constraints_json FROM connector_grants WHERE grant_scope = ? AND connector_id = ? AND capability = ?')
    .get(agent.grantScope, 'fake', 'fake.write') as { constraints_json: string };
  assert.equal(encryptedGrant.constraints_json.includes('a sensitive grant value'), false, 'grant constraints are encrypted at rest');
  grantDb.close();
  store.setGrant(agent.grantScope, 'fake', 'fake.write', {});
  await expectConnectorError(gateway.invoke(agent, 'fake.send', { body: 'body', credential: 'secret' }), 'missing_request_key');

  // Proposal retries share an approval only for the same caller, action, and provider generation.
  const initialBody = 'RAW_BODY_DO_NOT_LOG';
  const initialCredential = 'RAW_TOKEN_DO_NOT_LOG';
  const proposal = await gateway.invoke(agent, 'fake.send', { body: initialBody, credential: initialCredential }, 'stable-send-key');
  assert.equal(proposal.status, 'pending_approval');
  if (proposal.status !== 'pending_approval') throw new Error('Expected a pending approval.');
  const proposedReview = gateway.getApproval(trustedOperator, proposal.approvalId);
  assert.deepEqual(proposedReview.preview, { connectorId: 'fake', providerAccount: 'gmail-account-A', action: { action: 'send', body: initialBody } });
  assert.match(proposedReview.previewDigest || '', /^[a-f0-9]{64}$/);
  assert.deepEqual(gateway.getApprovalStatus(agent, proposal.approvalId), {
    approvalId: proposal.approvalId, status: 'pending', edited: false,
  });
  assert.equal(JSON.stringify(gateway.getApprovalStatus(agent, proposal.approvalId)).includes(initialBody), false);
  expectSyncConnectorError(() => gateway.getApprovalStatus(otherAgent, proposal.approvalId), 'not_found');
  expectSyncConnectorError(() => gateway.getApprovalStatus(attackerActor, proposal.approvalId), 'not_authorized');
  const replayedProposal = await gateway.invoke(agent, 'fake.send', { credential: initialCredential, body: initialBody }, 'stable-send-key');
  assert.equal(replayedProposal.status, 'pending_approval');
  if (replayedProposal.status !== 'pending_approval') throw new Error('Expected the existing pending approval.');
  assert.equal(replayedProposal.approvalId, proposal.approvalId);
  const changedTransportMetadata = await gateway.invoke(
    restartedAgent,
    'fake.send', { credential: initialCredential, body: initialBody }, 'stable-send-key',
  );
  assert.equal(changedTransportMetadata.status, 'pending_approval');
  if (changedTransportMetadata.status !== 'pending_approval') throw new Error('Expected an idempotent approval after agent restart.');
  assert.equal(changedTransportMetadata.approvalId, proposal.approvalId);
  const longBody = 'B'.repeat(5_000);
  const longProposal = await gateway.invoke(agent, 'fake.send', { body: longBody, credential: 'private token' }, 'long-preview-key');
  assert.equal(longProposal.status, 'pending_approval');
  if (longProposal.status !== 'pending_approval') throw new Error('Expected a long-body approval preview.');
  assert.equal((gateway.getApproval(trustedOperator, longProposal.approvalId).preview as { action: { body: string } }).action.body,
    longBody, 'approval preview must not silently truncate the body');
  await expectConnectorError(gateway.invoke(agent, 'fake.send', { body: 'different body', credential: initialCredential }, 'stable-send-key'), 'idempotency_conflict');
  await expectConnectorError(gateway.invoke(agent, 'fake.send-constrained', { body: initialBody, credential: initialCredential }, 'stable-send-key'), 'idempotency_conflict');

  // Forged actors cannot read preview/status or approve; trusted approval edits require another confirmation.
  expectSyncConnectorError(() => gateway.getApproval(attackerActor, proposal.approvalId), 'not_authorized');
  await expectConnectorError(gateway.decide(attackerActor, proposal.approvalId, 'approve'), 'not_authorized');
  const review = gateway.getApproval(trustedOperator, proposal.approvalId);
  assert.deepEqual(review.preview, { connectorId: 'fake', providerAccount: 'gmail-account-A', action: { action: 'send', body: initialBody } });
  await expectConnectorError(gateway.decide(trustedOperator, proposal.approvalId, 'approve'), 'approval_stale');
  await expectConnectorError(gateway.decide(trustedOperator, proposal.approvalId, 'approve', '0'.repeat(64)), 'approval_stale');
  const rawDb = new Database(databasePath, { readonly: true });
  const stored = rawDb.prepare('SELECT input_envelope, preview_envelope FROM connector_approvals WHERE id = ?').get(proposal.approvalId) as {
    input_envelope: string; preview_envelope: string;
  };
  assert.equal(stored.input_envelope.includes(initialBody), false);
  assert.equal(stored.input_envelope.includes(initialCredential), false);
  assert.equal(stored.preview_envelope.includes(initialBody), false);
  rawDb.close();

  await expectConnectorError(approve(proposal.approvalId, { body: 12, credential: 'edited' }), 'invalid_input');
  assert.equal(store.getApproval(proposal.approvalId)?.status, 'pending');
  store.removeGrant(agent.grantScope, 'fake', 'fake.write');
  await expectConnectorError(approve(proposal.approvalId, { body: 'edited', credential: 'edited-token' }), 'not_granted');
  store.setGrant(agent.grantScope, 'fake', 'fake.write', {});

  const beforeEditedApproval = driver.calls.filter((call) => call.operationId === 'fake.send').length;
  const editReview = await approve(proposal.approvalId, {
    body: 'EDITED_BODY_DO_NOT_LOG', credential: 'EDITED_TOKEN_DO_NOT_LOG',
  });
  assert.equal(editReview.status, 'pending_approval');
  if (editReview.status !== 'pending_approval') throw new Error('An edit must remain pending for confirmation.');
  assert.deepEqual(editReview.preview, { connectorId: 'fake', providerAccount: 'gmail-account-A', action: { action: 'send', body: 'EDITED_BODY_DO_NOT_LOG' } });
  assert.equal(driver.calls.filter((call) => call.operationId === 'fake.send').length, beforeEditedApproval);
  await expectConnectorError(gateway.decide(trustedOperator, proposal.approvalId, 'approve', review.previewDigest!), 'approval_stale');
  const approved = await approve(proposal.approvalId);
  assert.equal(approved.status, 'approved');
  if (approved.status !== 'approved') throw new Error('Expected approved decision.');
  assert.equal(approved.edited, true);
  assert.deepEqual(gateway.getApprovalStatus(restartedAgent, proposal.approvalId), {
    approvalId: proposal.approvalId, status: 'approved', edited: true,
  });
  assert.equal(driver.calls.filter((call) => call.operationId === 'fake.send').length, beforeEditedApproval + 1);
  assert.deepEqual(driver.calls.filter((call) => call.operationId === 'fake.send').at(-1), {
    operationId: 'fake.send',
    input: { body: 'EDITED_BODY_DO_NOT_LOG', credential: 'EDITED_TOKEN_DO_NOT_LOG' },
    accountId: 'gmail-account-A',
    generation: 'generation-1',
  });
  await expectConnectorError(gateway.decide(attackerActor, proposal.approvalId, 'approve'), 'not_authorized');
  const approvedReplay = await approve(proposal.approvalId);
  assert.equal(approvedReplay.status, 'approved');
  assert.equal(driver.calls.filter((call) => call.operationId === 'fake.send').length, beforeEditedApproval + 1);
  const idempotentAfterApproval = await gateway.invoke(agent, 'fake.send', { body: initialBody, credential: initialCredential }, 'stable-send-key');
  assert.deepEqual(idempotentAfterApproval, { status: 'approval_replay', operationId: 'fake.send', approvalId: proposal.approvalId, approvalStatus: 'approved' });

  // A changed provider account or generation invalidates an old proposal and is also bound into the key.
  const accountProposal = await gateway.invoke(agent, 'fake.send', { body: 'account-bound', credential: 'account-token' }, 'account-bound-key');
  assert.equal(accountProposal.status, 'pending_approval');
  if (accountProposal.status !== 'pending_approval') throw new Error('Expected account-bound approval.');
  activeConnection = { accountId: 'gmail-account-B', generation: 'generation-2', scopes: ['fake.read', 'fake.write'] };
  await expectConnectorError(approve(accountProposal.approvalId), 'connection_changed');
  assert.equal(store.getApproval(accountProposal.approvalId)?.status, 'stale');
  await expectConnectorError(gateway.invoke(agent, 'fake.send', { body: 'account-bound', credential: 'account-token' }, 'account-bound-key'), 'idempotency_conflict');
  activeConnection = { accountId: 'gmail-account-A', generation: 'generation-1', scopes: ['fake.read', 'fake.write'] };

  // Reconnect after the atomic claim but before the provider request must not use the new account.
  const raceProposal = await gateway.invoke(trustedOperator, 'fake.send', { body: 'preflight body', credential: 'preflight token' }, 'preflight-key');
  assert.equal(raceProposal.status, 'pending_approval');
  if (raceProposal.status !== 'pending_approval') throw new Error('Expected a pending preflight approval.');
  const beforePreflight = driver.calls.filter((call) => call.operationId === 'fake.send').length;
  driver.preflightDelayMs = 10;
  const pendingPreflight = approve(raceProposal.approvalId);
  activeConnection = { accountId: 'gmail-account-B', generation: 'generation-2', scopes: ['fake.read', 'fake.write'] };
  assert.equal((await pendingPreflight).status, 'unknown_external_outcome');
  assert.equal(driver.calls.filter((call) => call.operationId === 'fake.send').length, beforePreflight);
  driver.preflightDelayMs = 0;
  activeConnection = { accountId: 'gmail-account-A', generation: 'generation-1', scopes: ['fake.read', 'fake.write'] };

  // A grant change that changes the effective action stales the previous approval.
  store.setGrant(agent.grantScope, 'fake', 'fake.write', { bodySuffix: ' [first scope]' });
  const constrainedProposal = await gateway.invoke(agent, 'fake.send-constrained', { body: 'grant-change', credential: 'private-token' }, 'grant-bound-key');
  assert.equal(constrainedProposal.status, 'pending_approval');
  if (constrainedProposal.status !== 'pending_approval') throw new Error('Expected constrained approval.');
  assert.deepEqual(gateway.getApproval(trustedOperator, constrainedProposal.approvalId).preview,
    { connectorId: 'fake', providerAccount: 'gmail-account-A', action: { action: 'send', body: 'grant-change [first scope]' } });
  store.setGrant(agent.grantScope, 'fake', 'fake.write', { bodySuffix: ' [changed scope]' });
  await expectConnectorError(approve(constrainedProposal.approvalId), 'approval_stale');
  assert.equal(store.getApproval(constrainedProposal.approvalId)?.status, 'stale');
  const replacement = await gateway.invoke(agent, 'fake.send-constrained', { body: 'grant-change', credential: 'private-token' }, 'grant-bound-key-new');
  assert.equal(replacement.status, 'pending_approval');
  if (replacement.status !== 'pending_approval') throw new Error('Expected replacement approval.');
  assert.deepEqual(gateway.getApproval(trustedOperator, replacement.approvalId).preview,
    { connectorId: 'fake', providerAccount: 'gmail-account-A', action: { action: 'send', body: 'grant-change [changed scope]' } });
  assert.equal((await approve(replacement.approvalId)).status, 'approved');
  assert.deepEqual(driver.calls.filter((call) => call.operationId === 'fake.send-constrained').at(-1)?.input,
    { body: 'grant-change [changed scope]', credential: 'private-token' });
  store.setGrant(agent.grantScope, 'fake', 'fake.write', {});

  // Denial and expiry are terminal and do not execute provider writes.
  const beforeDeny = driver.calls.filter((call) => call.operationId === 'fake.send').length;
  const deniedProposal = await gateway.invoke(trustedOperator, 'fake.send', { body: 'deny body', credential: 'deny credential' }, 'deny-key');
  assert.equal(deniedProposal.status, 'pending_approval');
  if (deniedProposal.status !== 'pending_approval') throw new Error('Expected approval to deny.');
  assert.equal((await gateway.decide(trustedOperator, deniedProposal.approvalId, 'deny')).status, 'denied');
  const expiringProposal = await gateway.invoke(trustedOperator, 'fake.send', { body: 'expire body', credential: 'expire credential' }, 'expire-key');
  assert.equal(expiringProposal.status, 'pending_approval');
  if (expiringProposal.status !== 'pending_approval') throw new Error('Expected approval to expire.');
  nowMs += 31 * 60 * 1000;
  assert.equal((await approve(expiringProposal.approvalId)).status, 'expired');
  assert.equal(driver.calls.filter((call) => call.operationId === 'fake.send').length, beforeDeny);

  // In-process atomic claim prevents simultaneous approvals from invoking the driver twice.
  const concurrentProposal = await gateway.invoke(trustedOperator, 'fake.send', { body: 'concurrent body', credential: 'concurrent credential' }, 'concurrent-key');
  assert.equal(concurrentProposal.status, 'pending_approval');
  if (concurrentProposal.status !== 'pending_approval') throw new Error('Expected concurrent approval.');
  const beforeConcurrent = driver.calls.filter((call) => call.operationId === 'fake.send').length;
  const concurrentResults = await Promise.all([
    approve(concurrentProposal.approvalId),
    approve(concurrentProposal.approvalId),
  ]);
  assert.deepEqual(new Set(concurrentResults.map((result) => result.status)), new Set(['approved', 'executing']));
  assert.equal(driver.calls.filter((call) => call.operationId === 'fake.send').length, beforeConcurrent + 1);
  assert.equal((await approve(concurrentProposal.approvalId)).status, 'approved');
  assert.equal(driver.calls.filter((call) => call.operationId === 'fake.send').length, beforeConcurrent + 1);

  // A driver-certified rejection before the external effect is distinct from a lost send response.
  const beforeNoEffect = driver.calls.filter((call) => call.operationId === 'fake.send').length;
  driver.failBeforeSend = true;
  const noEffectProposal = await gateway.invoke(trustedOperator, 'fake.send', { body: 'rejected body', credential: 'rejected credential' }, 'rejected-key');
  assert.equal(noEffectProposal.status, 'pending_approval');
  if (noEffectProposal.status !== 'pending_approval') throw new Error('Expected no-effect approval.');
  assert.deepEqual(await approve(noEffectProposal.approvalId), {
    status: 'failed_before_send', approvalId: noEffectProposal.approvalId, failureCode: 'provider_error',
  });
  driver.failBeforeSend = false;
  assert.equal((await approve(noEffectProposal.approvalId)).status, 'failed_before_send');
  assert.equal(driver.calls.filter((call) => call.operationId === 'fake.send').length, beforeNoEffect,
    'a known rejection cannot have performed a provider write');

  // Ambiguous provider outcomes are terminal and explicitly not exactly-once delivery.
  const beforeAmbiguous = driver.calls.filter((call) => call.operationId === 'fake.send').length;
  driver.failAfterSend = true;
  const ambiguousProposal = await gateway.invoke(trustedOperator, 'fake.send', { body: 'ambiguous body', credential: 'ambiguous credential' }, 'ambiguous-key');
  assert.equal(ambiguousProposal.status, 'pending_approval');
  if (ambiguousProposal.status !== 'pending_approval') throw new Error('Expected approval for ambiguous write.');
  assert.equal((await approve(ambiguousProposal.approvalId)).status, 'unknown_external_outcome');
  driver.failAfterSend = false;
  assert.equal((await approve(ambiguousProposal.approvalId)).status, 'unknown_external_outcome');
  assert.equal(driver.calls.filter((call) => call.operationId === 'fake.send').length, beforeAmbiguous + 1);

  // A second process cannot open the same store and recover another live process's executing row.
  const restartProposal = await gateway.invoke(trustedOperator, 'fake.send', { body: 'restart body', credential: 'restart credential' }, 'restart-key');
  assert.equal(restartProposal.status, 'pending_approval');
  if (restartProposal.status !== 'pending_approval') throw new Error('Expected restart approval.');
  const beforeRestart = driver.calls.filter((call) => call.operationId === 'fake.send').length;
  store.close();
  store = new ConnectorStore(databasePath, retention);
  gateway = makeGateway();
  assert.equal(store.getApproval(noEffectProposal.approvalId)?.status, 'failed_before_send',
    'a known no-effect failure remains distinct after restart');
  assert.equal((await approve(restartProposal.approvalId)).status, 'approved');
  assert.equal(driver.calls.filter((call) => call.operationId === 'fake.send').length, beforeRestart + 1);

  const crashProposal = await gateway.invoke(trustedOperator, 'fake.send', { body: 'crash body', credential: 'crash credential' }, 'crash-key');
  assert.equal(crashProposal.status, 'pending_approval');
  if (crashProposal.status !== 'pending_approval') throw new Error('Expected crash-recovery approval.');
  const crashApproval = store.getApproval(crashProposal.approvalId);
  assert.ok(crashApproval?.previewDigest && crashApproval.bindingHash);
  assert.equal(store.claimApproval(crashProposal.approvalId, crashApproval.input, crashApproval.previewDigest!, crashApproval.bindingHash!, new Date(nowMs).toISOString()).status, 'claimed');
  const competingStore = spawnSync(process.execPath, [
    '--import', 'tsx', '-e',
    "import { ConnectorStore } from './src/features/external-apps/server/connectors/connectorStore.ts'; try { new ConnectorStore(process.argv[1]); process.exit(9); } catch (error) { if (String(error).includes('already open')) process.exit(0); throw error; }",
    databasePath,
  ], { cwd: process.cwd(), env: process.env, encoding: 'utf8' });
  assert.equal(competingStore.status, 0, competingStore.stderr || competingStore.stdout);
  assert.throws(() => new ConnectorStore(databasePath, retention), /already open/, 'a second store in this process cannot recover live work');
  assert.equal(store.getApproval(crashProposal.approvalId)?.status, 'executing');
  const beforeCrashRecovery = driver.calls.filter((call) => call.operationId === 'fake.send').length;
  store.close();
  store = new ConnectorStore(databasePath, retention);
  gateway = makeGateway();
  assert.equal(store.getApproval(crashProposal.approvalId)?.status, 'unknown_external_outcome');
  assert.equal((await approve(crashProposal.approvalId)).status, 'unknown_external_outcome');
  assert.equal(driver.calls.filter((call) => call.operationId === 'fake.send').length, beforeCrashRecovery);

  // A stale lock with a reused current PID is recoverable without overriding a live matching lock.
  const reusedPidPath = path.join(tempDirectory, 'reused-pid.sqlite');
  const reusedPidStore = new ConnectorStore(reusedPidPath);
  reusedPidStore.close();
  const reusedPidDb = new Database(reusedPidPath);
  reusedPidDb.prepare('INSERT INTO connector_runtime_lock (singleton, owner_pid, owner_start_ms, owner_token) VALUES (1, ?, ?, ?)')
    .run(process.pid, 1, 'dead-process-token');
  reusedPidDb.close();
  const recoveredPidStore = new ConnectorStore(reusedPidPath);
  recoveredPidStore.close();

  // Audits never contain query/body/token values, and all approval payloads are encrypted at rest.
  const auditJson = JSON.stringify(store.listAudit());
  for (const secret of [
    'RAW_BODY_DO_NOT_LOG', 'RAW_TOKEN_DO_NOT_LOG', 'EDITED_BODY_DO_NOT_LOG', 'EDITED_TOKEN_DO_NOT_LOG',
    'grant-change', 'private-token', 'RAW_QUERY_DO_NOT_LOG',
  ]) assert.equal(auditJson.includes(secret), false, `audit must omit ${secret}`);
  assert.equal(auditJson.includes(agent.grantScope), false, 'audit must not retain the raw agent grant scope');
  const agentAudit = store.listAudit().find((row) => row.principal.kind === 'agent');
  assert.ok(agentAudit?.principal.kind === 'agent');
  assert.match(agentAudit.principal.grantScopeHash, /^[a-f0-9]{64}$/);
  const persisted = new Database(databasePath, { readonly: true });
  const approvalRows = persisted.prepare('SELECT input_envelope, preview_envelope, result_envelope, summary FROM connector_approvals').all();
  const persistedApprovalText = JSON.stringify(approvalRows);
  for (const secret of ['RAW_BODY_DO_NOT_LOG', 'RAW_TOKEN_DO_NOT_LOG', 'EDITED_BODY_DO_NOT_LOG', 'EDITED_TOKEN_DO_NOT_LOG']) {
    assert.equal(persistedApprovalText.includes(secret), false, `approval database must omit ${secret}`);
  }
  persisted.close();
  assert.ok(store.listAudit().some((row) => row.outcome === 'pending_approval'));
  assert.ok(store.listAudit().some((row) => row.outcome === 'denied'));
  assert.ok(store.listAudit().some((row) => row.outcome === 'unknown_external_outcome'));

  // Explicit retention scrubs encrypted approval payloads and deletes old audit records.
  const retentionCutoff = new Date(nowMs + 8 * 24 * 60 * 60 * 1000);
  store.purgeRetainedData(retentionCutoff);
  const purged = new Database(databasePath, { readonly: true });
  const purgedRow = purged.prepare('SELECT input_envelope, result_envelope, preview_envelope FROM connector_approvals WHERE id = ?').get(proposal.approvalId) as {
    input_envelope: string | null; result_envelope: string | null; preview_envelope: string | null;
  };
  assert.equal(purgedRow.input_envelope, null);
  assert.equal(purgedRow.result_envelope, null);
  assert.equal(purgedRow.preview_envelope, null);
  assert.equal(purged.prepare('SELECT COUNT(*) AS count FROM connector_audit').get()?.count, 0);
  purged.close();
  assert.equal(store.getApproval(proposal.approvalId)?.payloadPurged, true);

  // The bounded server limiter is shared across principals for the same account+operation and atomic under concurrency.
  const limiterPath = path.join(tempDirectory, 'limiter.sqlite');
  const limiterStore = new ConnectorStore(limiterPath);
  const limiterDriver = new FakeConnectorDriver();
  limiterStore.setCapabilityEnabled('fake', 'fake.read', true);
  limiterStore.setGrant(agent.grantScope, 'fake', 'fake.read', {});
  const limiter = new ConnectorRateLimiter({ maxBuckets: 2, read: { limit: 1, windowMs: 60_000 }, write: { limit: 2, windowMs: 60_000 } });
  assert.throws(() => new ConnectorRateLimiter({ maxBuckets: Infinity }), /positive integer/);
  const limiterGateway = new ConnectorGateway({
    drivers: [limiterDriver], store: limiterStore,
    connection: () => ({ accountId: 'same-rate-account', generation: 'g1', scopes: ['fake.read', 'fake.write'] }),
    authenticate: (actor) => actor === trustedOperator ? { kind: 'operator' } : actor === agent ? agent : null,
    rateLimiter: limiter,
    rateLimitNow: () => nowMs,
  });
  try {
    const raced = await Promise.allSettled([
      limiterGateway.invoke(trustedOperator, 'fake.search', { query: 'race-one' }),
      limiterGateway.invoke(agent, 'fake.search', { query: 'race-two' }),
    ]);
    assert.equal(raced.filter((result) => result.status === 'fulfilled').length, 1);
    const rejected = raced.find((result) => result.status === 'rejected');
    assert.ok(rejected?.status === 'rejected' && rejected.reason instanceof ConnectorError && rejected.reason.code === 'rate_limited');
    assert.equal(limiterDriver.calls.filter((call) => call.operationId === 'fake.search').length, 1);
    const capacityLimiter = new ConnectorRateLimiter({ maxBuckets: 2, read: { limit: 1, windowMs: 60_000 } });
    assert.equal(capacityLimiter.consume('account-operation-1', 'read', nowMs).allowed, true);
    assert.equal(capacityLimiter.consume('account-operation-2', 'read', nowMs).allowed, true);
    assert.equal(capacityLimiter.consume('account-operation-3', 'read', nowMs).allowed, false, 'capacity exhaustion fails closed');
    assert.equal(capacityLimiter.trackedBucketCount, 2, 'limiter storage remains bounded');
  } finally {
    limiterStore.close();
  }
} finally {
  try { store.close(); } catch { /* Store may have been closed before a simulated restart. */ }
  fs.rmSync(tempDirectory, { recursive: true, force: true });
}

console.log('Connector gateway tests passed.');
