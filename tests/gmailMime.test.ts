import assert from 'node:assert/strict';
import { buildGmailMime } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailMime';

const mime = buildGmailMime({
  to: ['to@example.com'], cc: ['copy@example.com'], bcc: ['blind@example.com'],
  from: 'sender@example.com', replyTo: 'sender@example.com',
  subject: 'Résumé', html: '<p>Hello</p>', text: 'Hello',
  inReplyTo: '<original@example.com>', references: '<first@example.com> <original@example.com>',
  headers: { 'X-Gods-Eye-Message-Type': 'reply', 'Subject': 'injected', 'X-Injection': 'ok\r\nBcc: attacker@example.com' },
  attachments: [{ filename: 'note.txt', contentType: 'text/plain', data: Buffer.from('fixture').toString('base64') }],
});
assert.match(mime, /^From: sender@example\.com\r\nTo: to@example\.com\r\nCc: copy@example\.com\r\nBcc: blind@example\.com/m);
assert.match(mime, /Subject: =\?UTF-8\?B\?/);
assert.equal(mime.includes('Subject: injected'), false);
assert.equal(mime.includes('\r\nBcc: attacker@example.com'), false);
assert.match(mime, /In-Reply-To: <original@example\.com>/);
assert.match(mime, /References: <first@example\.com> <original@example\.com>/);
assert.match(mime, /Content-Type: multipart\/mixed; boundary="gods-eye-mixed-/);
assert.match(mime, /Content-Type: multipart\/alternative; boundary="gods-eye-alt-/);
assert.match(mime, /Content-Disposition: attachment; filename="note\.txt"/);
assert.match(mime, /Zml4dHVyZQ==/);
assert.match(mime, /SGVsbG8=/);

const noAttachment = buildGmailMime({ to: ['to@example.com'], subject: 'Plain', html: '', text: 'Only text' });
assert.match(noAttachment, /Content-Type: multipart\/alternative/);
assert.equal(noAttachment.includes('multipart/mixed'), false);
assert.match(noAttachment, /T25seSB0ZXh0/);
console.log('gmailMime: shared MIME serialization and header safety passed');
