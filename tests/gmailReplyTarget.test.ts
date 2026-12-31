import assert from 'node:assert/strict';
import { gmailReplyTargetFromMessage } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailReplyTarget';

const target = gmailReplyTargetFromMessage({
  threadId: 'thread-1',
  payload: { headers: [
    { name: 'From', value: 'Publisher <editor@example.com>' },
    { name: 'sUBJECT', value: 'Daily brief' },
    { name: 'Message-ID', value: '<message@example.com>' },
    { name: 'References', value: '<older@example.com>' },
  ] },
});
assert.deepEqual(target, {
  recipient: 'editor@example.com', subject: 'Re: Daily brief',
  threadId: 'thread-1', inReplyTo: '<message@example.com>',
  references: '<older@example.com> <message@example.com>',
});
assert.equal(gmailReplyTargetFromMessage({ payload: { headers: [
  { name: 'From', value: 'editor@example.com' }, { name: 'Subject', value: 'Re: Already replied' },
] } }).subject, 'Re: Already replied');
assert.deepEqual(gmailReplyTargetFromMessage({
  threadId: 'bad\r\nheader', payload: { headers: [
    { name: 'From', value: 'Name <bad\r\nInjected@example.com>' },
    { name: 'Message-ID', value: '<old@example.com>\r\nBcc: hidden@example.com' },
  ] },
}), { subject: 'Re: Gmail thread' }, 'malformed provider headers never enter the reply target');
assert.deepEqual(gmailReplyTargetFromMessage(null), { subject: 'Re: Gmail thread' });
console.log('gmailReplyTarget: resolved and malformed source header contracts passed');
