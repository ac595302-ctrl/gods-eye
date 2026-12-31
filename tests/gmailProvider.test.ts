import assert from 'node:assert/strict';
import { prepareGmailAction } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailAction';
import { GmailProviderExecutor } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailProvider';
import type { OperationContext } from '../src/features/external-apps/server/connectors/types';
import { ConnectorNoEffectError } from '../src/features/external-apps/server/connectors/types';

let currentGeneration = 'connection-1';
const context: OperationContext = {
  connection: { accountId: 'owner@example.com', generation: 'connection-1' },
  assertCurrentConnection() {
    if (currentGeneration !== this.connection.generation) throw new Error('Connection changed.');
  },
};
const requests: Array<{ url: string; method: string; body: Record<string, unknown>; authorization: string; redirect: RequestRedirect; hasDeadline: boolean }> = [];
let nextResponse = new Response(JSON.stringify({ id: 'message-1', threadId: 'thread-1' }), { status: 200 });
const cooldowns: string[] = [];
const executor = new GmailProviderExecutor({
  resolveAuth: async () => ({ accessToken: 'private-access-token', accountEmail: 'owner@example.com', generation: currentGeneration }),
  assertWriteReady: () => undefined,
  recordProviderError: (message, retryAfter) => { cooldowns.push(`${message}:${retryAfter || ''}`); },
  fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({
      url: String(url), method: String(init?.method),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      authorization: new Headers(init?.headers).get('authorization') || '',
      redirect: init?.redirect || 'follow',
      hasDeadline: init?.signal instanceof AbortSignal,
    });
    return nextResponse;
  }) as typeof fetch,
});

const send = prepareGmailAction({
  kind: 'send', to: ['recipient@example.com'], cc: ['copy@example.com'], bcc: ['blind@example.com'],
  subject: 'Brief', text: 'Evidence summary', threadId: 'thread-1',
  attachments: [{ filename: 'evidence.txt', contentType: 'text/plain', data: Buffer.from('attachment').toString('base64') }],
});
assert.deepEqual(await executor.execute(send, context), { messageId: 'message-1', threadId: 'thread-1' });
assert.equal(requests.length, 1);
assert.equal(requests[0].url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
assert.equal(requests[0].method, 'POST');
assert.equal(requests[0].authorization, 'Bearer private-access-token');
assert.equal(requests[0].redirect, 'error', 'Gmail writes must not follow provider redirects with credentials');
assert.equal(requests[0].hasDeadline, true, 'an executing approval must not hang indefinitely');
assert.equal(requests[0].body.threadId, 'thread-1');
const mime = Buffer.from(String(requests[0].body.raw), 'base64url').toString('utf8');
assert.match(mime, /To: recipient@example\.com/);
assert.match(mime, /Cc: copy@example\.com/);
assert.match(mime, /Bcc: blind@example\.com/);
assert.match(mime, /From: owner@example\.com/);
assert.match(mime, /Subject: Brief/);
assert.match(mime, /Content-Disposition: attachment; filename="evidence\.txt"/);
assert.match(mime, /RXZpZGVuY2Ugc3VtbWFyeQ==/);

const draft = prepareGmailAction({ kind: 'draft', subject: 'Unfinished', draftId: 'draft/with slash', threadId: 'source-thread' });
nextResponse = new Response(JSON.stringify({ id: 'draft-1', message: { id: 'draft-message-1' } }), { status: 200 });
assert.deepEqual(await executor.execute(draft, context), { draftId: 'draft-1', messageId: 'draft-message-1', threadId: 'source-thread' });
assert.equal(requests[1].method, 'PUT');
assert.match(requests[1].url, /drafts\/draft%2Fwith%20slash$/);
assert.equal(typeof (requests[1].body.message as Record<string, unknown>).raw, 'string');

nextResponse = new Response(JSON.stringify({ id: 'message-without-thread' }), { status: 200 });
assert.deepEqual(await executor.execute(send, context), { messageId: 'message-without-thread', threadId: 'thread-1' },
  'the approved reply thread remains available if Gmail omits it from the receipt');

currentGeneration = 'connection-2';
await assert.rejects(executor.execute(send, context), (error: unknown) => error instanceof ConnectorNoEffectError
  && error.code === 'connection_changed');
assert.equal(requests.length, 3, 'a reconnected account never receives an old approved write');
currentGeneration = 'connection-1';

nextResponse = new Response(JSON.stringify({ error: { message: 'quota exceeded' } }), { status: 429, headers: { 'retry-after': '60' } });
await assert.rejects(executor.execute(send, context), (error: unknown) => error instanceof ConnectorNoEffectError
  && error.code === 'rate_limited');
assert.equal(cooldowns.at(-1), 'quota exceeded:60');

nextResponse = new Response(JSON.stringify({ error: { message: 'bad request' } }), { status: 400 });
await assert.rejects(executor.execute(send, context), (error: unknown) => error instanceof ConnectorNoEffectError
  && error.code === 'provider_error');

nextResponse = new Response(JSON.stringify({ error: { message: 'upstream failure' } }), { status: 503 });
await assert.rejects(executor.execute(send, context), (error: unknown) => error instanceof Error && !(error instanceof ConnectorNoEffectError));

nextResponse = new Response(JSON.stringify({}), { status: 200 });
await assert.rejects(executor.execute(send, context), (error: unknown) => error instanceof Error && !(error instanceof ConnectorNoEffectError));
const timeoutExecutor = new GmailProviderExecutor({
  resolveAuth: async () => ({ accessToken: 'private-access-token', accountEmail: 'owner@example.com', generation: 'connection-1' }),
  assertWriteReady: () => undefined,
  recordProviderError: () => undefined,
  fetchImpl: (async () => { throw new DOMException('Provider response timed out.', 'TimeoutError'); }) as typeof fetch,
});
await assert.rejects(timeoutExecutor.execute(send, context),
  (error: unknown) => error instanceof Error && !(error instanceof ConnectorNoEffectError),
  'a timeout after dispatch remains an ambiguous external outcome');
console.log('gmailProvider: MIME, bound account, rejection, cooldown and ambiguous outcomes passed');
