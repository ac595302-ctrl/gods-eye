import assert from 'node:assert/strict';
import type { StoredOAuthToken } from '../src/features/external-apps/server/oauth/oauthTokenStore';
import { GmailConnectorHost } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailHost';
import { ConnectorError } from '../src/features/external-apps/server/connectors/types';

let token: StoredOAuthToken = {
  accessToken: 'bound-token', accountEmail: 'owner@example.com', connectedAt: 1790171000000,
  scope: 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send',
};
let reads = 0;
let readReady = true;
let replyStatus = 200;
let retryMs: number | undefined;
let disconnectDuringRead = false;
const host = new GmailConnectorHost({
  currentToken: () => token,
  validToken: async () => token,
  resolveAccountEmail: async () => token.accountEmail || '',
  assertReadReady: () => { if (!readReady) throw new ConnectorError('rate_limited', 'Read cooldown active.'); },
  assertWriteReady: () => undefined,
  recordReadRateLimit: (value) => { retryMs = value; },
  recordProviderError: () => undefined,
  readTransport: {
    async get(path, params, accessToken) {
      reads += 1;
      assert.equal(path, '/gmail/v1/users/me/messages/source123');
      assert.equal(accessToken, token.accessToken);
      assert.equal(params.get('format'), 'metadata');
      assert.deepEqual(params.getAll('metadataHeaders'), ['From', 'Subject', 'Message-ID', 'References']);
      if (disconnectDuringRead) token = { ...token, connectedAt: token.connectedAt + 1 };
      return {
        status: replyStatus,
        payload: { threadId: 'thread123', payload: { headers: [
          { name: 'From', value: 'Editor <editor@example.com>' },
          { name: 'Subject', value: 'Morning report' },
          { name: 'Message-ID', value: '<source@example.com>' },
        ] } },
        ...(replyStatus === 429 ? { retryAfterMs: 90_000 } : {}),
      };
    },
  },
});

await assert.rejects(host.replyTarget('../bad'), (error: unknown) => error instanceof ConnectorError && error.code === 'invalid_input');
assert.equal(reads, 0);
assert.deepEqual(await host.replyTarget('source123'), {
  recipient: 'editor@example.com', subject: 'Re: Morning report',
  threadId: 'thread123', inReplyTo: '<source@example.com>', references: '<source@example.com>',
});
readReady = false;
await assert.rejects(host.replyTarget('source123'), (error: unknown) => error instanceof ConnectorError && error.code === 'rate_limited');
assert.equal(reads, 1, 'host cooldown stops reply-source reads');
readReady = true;
replyStatus = 429;
await assert.rejects(host.replyTarget('source123'), (error: unknown) => error instanceof ConnectorError && error.code === 'rate_limited');
assert.equal(retryMs, 90_000);
replyStatus = 200;
disconnectDuringRead = true;
await assert.rejects(host.replyTarget('source123'), (error: unknown) => error instanceof ConnectorError && error.code === 'connection_changed');
token = { ...token, scope: 'https://www.googleapis.com/auth/gmail.send' };
disconnectDuringRead = false;
await assert.rejects(host.replyTarget('source123'), (error: unknown) => error instanceof ConnectorError && error.code === 'scope_missing');
assert.equal(reads, 3, 'missing read scope prevents provider I/O');

console.log('Gmail reply preflight binds account generation, headers, scope, cooldown and source read.');
