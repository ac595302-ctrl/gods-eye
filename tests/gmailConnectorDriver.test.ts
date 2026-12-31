import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConnectorStore } from '../src/features/external-apps/server/connectors/connectorStore';
import { ConnectorGateway } from '../src/features/external-apps/server/connectors/gateway';
import { GmailConnectorDriver } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailDriver';
import type { PreparedGmailAction } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailAction';
import { ConnectorError, type OperationContext, type ProviderConnectionSnapshot } from '../src/features/external-apps/server/connectors/types';

process.env.GODS_EYE_VAULT_KEY ||= 'gmail-connector-test-key-only';
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-gmail-driver-'));
const store = new ConnectorStore(path.join(directory, 'connectors.sqlite'));
const operator = Object.freeze({ subject: 'operator' });
const calls: PreparedGmailAction[] = [];
let gatewayNow = new Date();
let rateNow = 0;
let connection: ProviderConnectionSnapshot = {
  accountId: 'person@example.com', generation: 'generation-1',
  scopes: ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/gmail.compose'],
};
const driver = new GmailConnectorDriver({
  async execute(action: PreparedGmailAction, context: OperationContext) {
    context.assertCurrentConnection();
    calls.push(action);
    return action.kind === 'send' ? { messageId: `sent-${calls.length}` } : { draftId: `draft-${calls.length}` };
  },
});
const gateway = new ConnectorGateway({
  store,
  drivers: [driver],
  connection: () => connection,
  authenticate: (actor) => actor === operator ? { kind: 'operator' } : null,
  now: () => gatewayNow,
  rateLimitNow: () => (rateNow += 60_000),
});

try {
  store.setCapabilityEnabled('gmail', 'gmail.send', true, new Date().toISOString());
  store.setCapabilityEnabled('gmail', 'gmail.draft', true, new Date().toISOString());

  const send = await gateway.invoke(operator, 'gmail.send', {
    to: ['person@example.com'],
    subject: 'Notice\nnow',
    html: '<p>Approved copy</p><script>not-sent()</script>',
  }, 'send-key');
  assert.equal(send.status, 'pending_approval');
  if (send.status !== 'pending_approval') throw new Error('Expected approval.');
  assert.equal(calls.length, 0, 'proposing a message never contacts Gmail');
  const review = gateway.getApproval(operator, send.approvalId);
  const preview = review.preview as { providerAccount: string; action: { subject: string; html: string; text: string } };
  assert.equal(preview.providerAccount, 'person@example.com');
  assert.equal(preview.action.subject.includes('\n'), false);
  assert.equal(preview.action.html.includes('not-sent()'), false);
  assert.match(preview.action.text, /Approved copy/);
  assert.ok(review.previewDigest);
  const approved = await gateway.decide(operator, send.approvalId, 'approve', review.previewDigest);
  assert.equal(approved.status, 'approved');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].subject, preview.action.subject);
  assert.equal(calls[0].html, preview.action.html);
  assert.equal(calls[0].text, preview.action.text);
  assert.equal((await gateway.decide(operator, send.approvalId, 'approve', review.previewDigest)).status, 'approved');
  assert.equal(calls.length, 1, 'approval replay must not issue a second provider request');

  const draft = await gateway.invoke(operator, 'gmail.draft', { subject: 'Unfinished' }, 'draft-key');
  assert.equal(draft.status, 'pending_approval');
  if (draft.status !== 'pending_approval') throw new Error('Expected draft approval.');
  const draftReview = gateway.getApproval(operator, draft.approvalId);
  assert.equal((await gateway.decide(operator, draft.approvalId, 'approve', draftReview.previewDigest)).status, 'approved');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].kind, 'draft');

  const editable = await gateway.invoke(operator, 'gmail.send', {
    to: ['first@example.com'], text: 'Original text',
  }, 'editable-key');
  assert.equal(editable.status, 'pending_approval');
  if (editable.status !== 'pending_approval') throw new Error('Expected an editable approval.');
  const originalDigest = gateway.getApproval(operator, editable.approvalId).previewDigest;
  const edited = await gateway.decide(operator, editable.approvalId, 'approve', originalDigest, {
    to: ['other@example.com'], subject: 'Edited subject\ncleaned', text: 'Edited text',
  });
  assert.equal(edited.status, 'pending_approval', 'editing must not send before a second confirmation');
  assert.equal(calls.length, 2);
  const editedReview = gateway.getApproval(operator, editable.approvalId);
  assert.deepEqual((editedReview.preview as { action: { recipients: { to: string[] } } }).action.recipients.to,
    ['other@example.com']);
  assert.notEqual(editedReview.previewDigest, originalDigest);
  assert.equal((await gateway.decide(operator, editable.approvalId, 'approve', editedReview.previewDigest)).status, 'approved');
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[2].to, ['other@example.com']);
  assert.equal(calls[2].subject.includes('\n'), false);
  assert.equal(calls[2].text, 'Edited text');

  const denied = await gateway.invoke(operator, 'gmail.send', { to: ['person@example.com'], text: 'No send' }, 'denied-key');
  assert.equal(denied.status, 'pending_approval');
  if (denied.status !== 'pending_approval') throw new Error('Expected approval.');
  assert.equal((await gateway.decide(operator, denied.approvalId, 'deny')).status, 'denied');
  assert.equal(calls.length, 3);

  const stale = await gateway.invoke(operator, 'gmail.send', { to: ['person@example.com'], text: 'Old account' }, 'stale-key');
  assert.equal(stale.status, 'pending_approval');
  if (stale.status !== 'pending_approval') throw new Error('Expected approval.');
  const staleReview = gateway.getApproval(operator, stale.approvalId);
  connection = { ...connection, generation: 'generation-2' };
  await assert.rejects(gateway.decide(operator, stale.approvalId, 'approve', staleReview.previewDigest), /changed/);
  assert.equal(calls.length, 3);

  connection = { ...connection, scopes: ['https://mail.google.com/'] };
  const broadScopeDraft = await gateway.invoke(operator, 'gmail.draft', { subject: 'Broad scope' }, 'broad-scope');
  assert.equal(broadScopeDraft.status, 'pending_approval', 'existing Gmail full-mail OAuth scope remains accepted');

  await assert.rejects(gateway.invoke(operator, 'gmail.send', { to: ['person@example.com'], text: 'Body', hidden: 'not allowed' }, 'bad-key'), /invalid/);
  assert.equal(calls.length, 3);

  const attachmentBytes = Buffer.from('reviewable local attachment fixture');
  const withAttachment = { to: ['person@example.com'], text: 'Needs inspection',
    attachments: [{ filename: 'opaque.bin', contentType: 'application/octet-stream', data: attachmentBytes.toString('base64') }] };
  const attachmentProposal = await gateway.invoke(operator, 'gmail.send', withAttachment, 'reviewable-attachment');
  assert.equal(attachmentProposal.status, 'pending_approval');
  if (attachmentProposal.status !== 'pending_approval') throw new Error('Expected an attachment approval.');
  assert.equal(calls.length, 3, 'proposing an attachment never contacts Gmail');
  const attachmentReview = gateway.getApproval(operator, attachmentProposal.approvalId);
  const attachmentAction = attachmentReview.preview as { action: { attachments: Array<{ filename: string; sizeBytes: number; sha256: string; data?: string }> } };
  const attachmentMetadata = attachmentAction.action.attachments[0];
  assert.deepEqual({ filename: attachmentMetadata.filename, sizeBytes: attachmentMetadata.sizeBytes }, {
    filename: 'opaque.bin', sizeBytes: attachmentBytes.length,
  });
  assert.equal(Object.hasOwn(attachmentMetadata, 'data'), false, 'preview JSON contains metadata only');
  assert.equal(JSON.stringify(attachmentReview).includes(attachmentBytes.toString('base64')), false, 'approval JSON never returns attachment bytes');
  const downloadedAttachment = gateway.getApprovalAttachment(operator, attachmentProposal.approvalId, 0);
  assert.equal(downloadedAttachment.filename, 'opaque.bin');
  assert.equal(downloadedAttachment.bytes.toString(), attachmentBytes.toString());
  assert.equal(downloadedAttachment.sha256, attachmentMetadata.sha256);
  await assert.rejects(gateway.decide(operator, attachmentProposal.approvalId, 'approve', attachmentReview.previewDigest),
    (error: unknown) => error instanceof ConnectorError && error.code === 'invalid_input');
  await assert.rejects(gateway.decide(operator, attachmentProposal.approvalId, 'approve', attachmentReview.previewDigest, undefined,
    [{ index: 0, sha256: '0'.repeat(64) }]),
  (error: unknown) => error instanceof ConnectorError && error.code === 'invalid_input');
  assert.equal(calls.length, 3, 'missing or mismatched attachment reviews cannot send');

  connection = { ...connection, generation: 'generation-attachment-reconnect' };
  await assert.rejects(gateway.decide(operator, attachmentProposal.approvalId, 'approve', attachmentReview.previewDigest, undefined,
    [{ index: 0, sha256: attachmentMetadata.sha256 }]),
  (error: unknown) => error instanceof ConnectorError && error.code === 'connection_changed');
  assert.equal(calls.length, 3, 'a reconnect invalidates attachment approval before provider execution');
  connection = { ...connection, generation: 'generation-2' };

  const approvedAttachmentProposal = await gateway.invoke(operator, 'gmail.send', withAttachment, 'approved-attachment');
  assert.equal(approvedAttachmentProposal.status, 'pending_approval');
  if (approvedAttachmentProposal.status !== 'pending_approval') throw new Error('Expected an attachment approval.');
  const approvedAttachmentReview = gateway.getApproval(operator, approvedAttachmentProposal.approvalId);
  const approvedMetadata = (approvedAttachmentReview.preview as { action: { attachments: Array<{ sha256: string }> } }).action.attachments[0];
  assert.equal((await gateway.decide(operator, approvedAttachmentProposal.approvalId, 'approve', approvedAttachmentReview.previewDigest, undefined,
    [{ index: 0, sha256: approvedMetadata.sha256 }])).status, 'approved');
  assert.equal(calls.length, 4);
  assert.equal(calls[3]?.attachments[0]?.data, attachmentBytes.toString('base64'));
  assert.equal((await gateway.decide(operator, approvedAttachmentProposal.approvalId, 'approve', approvedAttachmentReview.previewDigest, undefined,
    [{ index: 0, sha256: approvedMetadata.sha256 }])).status, 'approved');
  assert.equal(calls.length, 4, 'approval replay cannot send attachment bytes twice');

  // Simulate a pending proposal created by an older release; current review
  // and reconfirmation rules still apply before any provider action.
  const legacyDriver = new GmailConnectorDriver({ async execute() { throw new Error('Legacy fixture must not send.'); } });
  const legacySend = legacyDriver.operations.find((operation) => operation.id === 'gmail.send');
  assert.ok(legacySend);
  const legacyGateway = new ConnectorGateway({ store, drivers: [legacyDriver], connection: () => connection,
    authenticate: (actor) => actor === operator ? { kind: 'operator' } : null, now: () => gatewayNow });
  const pendingAttachment = await legacyGateway.invoke(operator, 'gmail.send', withAttachment, 'legacy-attachment');
  assert.equal(pendingAttachment.status, 'pending_approval');
  if (pendingAttachment.status !== 'pending_approval') throw new Error('Expected the legacy approval.');
  const attachmentDigest = gateway.getApproval(operator, pendingAttachment.approvalId).previewDigest;
  const legacyAttachment = legacyGateway.getApprovalAttachment(operator, pendingAttachment.approvalId, 0);
  assert.equal(legacyAttachment.bytes.toString(), attachmentBytes.toString());
  await assert.rejects(gateway.decide(operator, pendingAttachment.approvalId, 'approve', attachmentDigest),
    (error: unknown) => error instanceof ConnectorError && error.code === 'invalid_input');
  assert.equal(calls.length, 4, 'legacy attachment approvals also require review');
  const attachmentRemoved = await gateway.decide(operator, pendingAttachment.approvalId, 'approve', attachmentDigest, {
    to: ['person@example.com'], text: 'Attachment removed for review',
  });
  assert.equal(attachmentRemoved.status, 'pending_approval', 'an edit is a new proposal, not a provider write');
  assert.equal(calls.length, 4);
  const safeDigest = gateway.getApproval(operator, pendingAttachment.approvalId).previewDigest;
  assert.equal((await gateway.decide(operator, pendingAttachment.approvalId, 'approve', safeDigest)).status, 'approved');
  assert.equal(calls.length, 5);
  assert.equal(calls[4].attachments.length, 0);

  const tamperedProposal = await gateway.invoke(operator, 'gmail.send', withAttachment, 'tampered-attachment');
  assert.equal(tamperedProposal.status, 'pending_approval');
  if (tamperedProposal.status !== 'pending_approval') throw new Error('Expected a pending attachment proposal.');
  const originalGetApproval = store.getApproval.bind(store);
  Object.defineProperty(store, 'getApproval', {
    configurable: true,
    value: (id: string) => {
      const approval = originalGetApproval(id);
      if (id !== tamperedProposal.approvalId || !approval || !approval.preview || typeof approval.preview !== 'object') return approval;
      const preview = approval.preview as Record<string, unknown>;
      const action = preview.action as Record<string, unknown>;
      const attachments = action.attachments as Array<Record<string, unknown>>;
      return { ...approval, preview: { ...preview, action: { ...action, attachments: [{ ...attachments[0], sha256: '0'.repeat(64) }] } } };
    },
  });
  try {
    assert.throws(() => gateway.getApprovalAttachment(operator, tamperedProposal.approvalId, 0),
      (error: unknown) => error instanceof ConnectorError && error.code === 'approval_stale');
  } finally {
    delete (store as unknown as { getApproval?: unknown }).getApproval;
  }
  assert.equal(calls.length, 5, 'preview tampering stales the proposal and never sends');

  await assert.rejects(gateway.invoke(operator, 'gmail.send', {
    to: ['person@example.com'], text: 'Oversized proposal',
    attachments: [{ filename: 'too-large.bin', data: 'A'.repeat(12 * 1024 * 1024) }],
  }, 'oversized-attachment'), (error: unknown) => error instanceof ConnectorError
    && error.code === 'invalid_input' && /12 MiB request limit/.test(error.message));
  assert.equal(calls.length, 5, 'oversized attachments are rejected, never silently dropped or sent');

  const expiringProposal = await gateway.invoke(operator, 'gmail.send', withAttachment, 'expiring-attachment');
  assert.equal(expiringProposal.status, 'pending_approval');
  if (expiringProposal.status !== 'pending_approval') throw new Error('Expected an expiring attachment proposal.');
  const expiryStart = gatewayNow;
  gatewayNow = new Date(expiryStart.getTime() + 31 * 60 * 1000);
  assert.throws(() => gateway.getApprovalAttachment(operator, expiringProposal.approvalId, 0),
    (error: unknown) => error instanceof ConnectorError && error.code === 'approval_stale');
  gatewayNow = expiryStart;
  assert.equal(calls.length, 5, 'expired attachment payloads are not downloadable or executable');
  console.log('gmailConnectorDriver: effective approval, replay, denial, reconnect and scope checks passed');
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
}
