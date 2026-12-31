import assert from 'node:assert/strict';
import { parseGmailWriteOutcome } from '../src/features/external-apps/runtime/gmailClient';

assert.deepEqual(parseGmailWriteOutcome({ ok: true, status: 'awaiting_approval', approvalId: 'approval_1' }, 'send'), {
  status: 'awaiting_approval', approvalId: 'approval_1',
});
assert.deepEqual(parseGmailWriteOutcome({ ok: true, status: 'sent', messageId: 'message_1', threadId: 'thread_1' }, 'send'), {
  status: 'sent', messageId: 'message_1', threadId: 'thread_1',
});
assert.deepEqual(parseGmailWriteOutcome({ ok: true, status: 'draft_saved', draftId: 'draft_1' }, 'draft'), {
  status: 'draft_saved', draftId: 'draft_1',
});
assert.deepEqual(parseGmailWriteOutcome({ status: 'unknown_external_outcome', approvalId: 'approval_2' }, 'send'), {
  status: 'unknown_external_outcome', approvalId: 'approval_2',
});
for (const invalid of [
  { ok: true },
  { ok: true, messageId: 'message_1' },
  { messageId: 'message_1' },
  { ok: false, messageId: 'message_1' },
  { ok: true, status: 'awaiting_approval' },
  { ok: true, status: 'sent' },
  { ok: true, status: 'approved', messageId: 'message_1' },
  { ok: true, status: 'sent', draftId: 'draft_1' },
]) {
  assert.throws(() => parseGmailWriteOutcome(invalid, 'send'), /Gmail/);
}

console.log('Gmail write clients distinguish approval from confirmed provider effects.');
