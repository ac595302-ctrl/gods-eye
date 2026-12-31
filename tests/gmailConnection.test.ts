import assert from 'node:assert/strict';
import { gmailConnectionSnapshot } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailConnection';
import type { StoredOAuthToken } from '../src/features/external-apps/server/oauth/oauthTokenStore';

const token: StoredOAuthToken = {
  accessToken: 'access-token-1', refreshToken: 'refresh-token-1',
  connectedAt: 1790171000000, accountEmail: 'Person@Example.com',
  scope: 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.compose',
};
assert.deepEqual(gmailConnectionSnapshot(token), {
  accountId: 'person@example.com', generation: '1790171000000',
  scopes: ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/gmail.compose'],
});
assert.equal(gmailConnectionSnapshot({ ...token, accessToken: 'rotated-access-token', refreshToken: 'rotated-refresh-token' })?.generation,
  gmailConnectionSnapshot(token)?.generation, 'token refresh must not invalidate a pending approval');
assert.notEqual(gmailConnectionSnapshot({ ...token, connectedAt: token.connectedAt + 1 })?.generation,
  gmailConnectionSnapshot(token)?.generation, 'reconnect must invalidate a pending approval');
assert.equal(gmailConnectionSnapshot({ ...token, accountEmail: undefined }), null);
assert.equal(gmailConnectionSnapshot({ ...token, accountEmail: 'invalid' }), null);
assert.equal(gmailConnectionSnapshot({ ...token, accessToken: '' }), null);
console.log('gmailConnection: verified account binding and refresh/reconnect generations passed');
