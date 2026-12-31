import assert from 'node:assert/strict';
import { GmailConnectorHost } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailHost';
import type { StoredOAuthToken } from '../src/features/external-apps/server/oauth/oauthTokenStore';
let token: StoredOAuthToken = { accessToken: 'fixture', accountEmail: 'owner@example.com', connectedAt: 1234, scope: 'https://www.googleapis.com/auth/gmail.readonly' };
let changeAccount = false, reads = 0, size = 5;
const host = new GmailConnectorHost({ currentToken: () => token, validToken: async () => token, resolveAccountEmail: async () => token.accountEmail!, assertReadReady: () => {}, assertWriteReady: () => {}, recordReadRateLimit: () => {}, recordProviderError: () => {}, readTransport: { get: async path => {
  reads++;
  if (path.endsWith('/attachments/owned-attachment')) { if (changeAccount) token = { ...token, connectedAt: 4321 }; return { status: 200, payload: { data: Buffer.from('hello').toString('base64url') } }; }
  assert.equal(path, '/gmail/v1/users/me/messages/fixture-message');
  return { status: 200, payload: { id: 'fixture-message', payload: { partId: '', parts: [{ partId: '1.2', filename: 'hello.txt', mimeType: 'text/plain', body: { size, attachmentId: 'owned-attachment' } }] } } };
} } });
assert.equal((await host.attachment('fixture-message', '1.2')).bytes.toString(), 'hello');
assert.equal(reads, 2);
await assert.rejects(host.attachment('fixture-message', '9.9'), /not part/); assert.equal(reads, 3, 'unknown parts never fetch an attachment');
await assert.rejects(host.attachment('../foreign', '1.2'), /Invalid/);
size = 6; await assert.rejects(host.attachment('fixture-message', '1.2'), /size/);
size = 9 * 1024 * 1024; const before = reads; await assert.rejects(host.attachment('fixture-message', '1.2'), /8 MB/); assert.equal(reads, before + 1);
size = 5; changeAccount = true; await assert.rejects(host.attachment('fixture-message', '1.2'), /account changed/);
token = { ...token, scope: 'https://www.googleapis.com/auth/gmail.send' }; await assert.rejects(host.attachment('fixture-message', '1.2'), /message-read/);
console.log('Gmail MIME attachment membership, size, read scope and account binding passed.');
