import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { gmailActionPreview, prepareGmailAction } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailAction';
import { ConnectorError } from '../src/features/external-apps/server/connectors/types';

const bytes = Buffer.from('fixture attachment contents');
const action = prepareGmailAction({
  kind: 'send',
  to: [' Alice@example.com ', 'Alice@example.com'],
  cc: ['editor@example.com'],
  bcc: ['private@example.com'],
  subject: 'Before\nAfter',
  html: '<p>Hello <strong>world</strong></p><script>evil()</script>',
  attachments: [{ filename: 'notes.txt', contentType: 'text/plain', data: `data:text/plain;base64,${bytes.toString('base64')}` }],
  threadId: 'thread-1',
  inReplyTo: '<message@example.com>',
  references: '<older@example.com>',
  sourceType: 'reply',
});
const preview = gmailActionPreview(action);
assert.deepEqual(preview.recipients, {
  to: ['Alice@example.com'], cc: ['editor@example.com'], bcc: ['private@example.com'],
});
assert.equal(preview.subject, action.subject);
assert.equal(preview.text, action.text);
assert.equal(preview.html, action.html);
assert.equal(preview.html.includes('evil()'), false);
assert.equal(preview.threadId, action.threadId);
assert.equal(preview.inReplyTo, action.inReplyTo);
assert.equal(preview.references, action.references);
assert.deepEqual(preview.attachments, [{
  filename: 'notes.txt', contentType: 'text/plain', sizeBytes: bytes.length,
  sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
}]);
assert.equal(JSON.stringify(preview).includes(bytes.toString('base64')), false);
assert.equal(action.attachments[0].data, bytes.toString('base64'));
assert.deepEqual(prepareGmailAction(action), action, 'normalizing an approval input again must not alter its effective action');

const mission = prepareGmailAction({ kind: 'send', to: ['ops@example.com'], text: 'Mission brief', missionId: 'mission_123', runId: 'run_456' });
assert.equal(mission.sourceType, 'mission');
assert.equal(gmailActionPreview(mission).headers['X-Gods-Eye-Mission-ID'], 'mission_123');
assert.deepEqual(prepareGmailAction(mission), mission);

const draft = prepareGmailAction({ kind: 'draft', subject: 'Working draft' });
assert.deepEqual(draft.to, []);
assert.equal(draft.subject, 'Working draft');

function rejects(input: Parameters<typeof prepareGmailAction>[0], message: RegExp) {
  assert.throws(() => prepareGmailAction(input), (error: unknown) => error instanceof ConnectorError
    && error.code === 'invalid_input' && message.test(error.message));
}

rejects({ kind: 'send', to: ['bad-address'], text: 'Body' }, /invalid address/);
rejects({ kind: 'send', to: ['x@example.com'] }, /requires a body/);
rejects({ kind: 'draft' }, /recipient, subject, or body/);
rejects({ kind: 'send', to: Array.from({ length: 26 }, (_, i) => `x${i}@example.com`), text: 'Body' }, /at most 25/);
rejects({ kind: 'send', to: ['x@example.com'], text: 'Body', attachments: [{ filename: 'a.txt', data: '!!!!' }] }, /base64/);
rejects({ kind: 'send', to: ['x@example.com'], text: 'Body', attachments: [{ filename: 'a.txt', data: 'YQ====' }] }, /base64/);
rejects({ kind: 'send', to: ['x@example.com'], text: 'Body', attachments: Array.from({ length: 9 }, () => ({ filename: 'a.txt', data: 'YQ==' })) }, /eight/);
rejects({ kind: 'send', to: ['x@example.com'], text: 'Body', missionId: 'bad\nInjected' }, /mission ID/);

console.log('gmailAction: effective preview and validation passed');
