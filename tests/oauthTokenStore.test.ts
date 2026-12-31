import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OAuthTokenStore } from '../src/features/external-apps/server/oauth/oauthTokenStore';
import { decryptLocalSecret } from '../src/platform/workspace/server/workspaceStore';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-oauth-token-store-'));
const tokenPath = path.join(root, 'oauth-tokens.json');
const originalKey = process.env.GODS_EYE_VAULT_KEY;
process.env.GODS_EYE_VAULT_KEY = 'oauth-token-store-test-key';

const gmail = {
  accessToken: 'gmail-access-secret',
  refreshToken: 'gmail-refresh-secret',
  connectedAt: 1_789_000_000_000,
  expiresAt: 1_789_003_600_000,
  accountEmail: 'private@example.test',
};

try {
  const store = new OAuthTokenStore(tokenPath);
  store.save('gmail', gmail);
  const encrypted = fs.readFileSync(tokenPath, 'utf8');
  assert.match(encrypted, /gods-eye\.oauth-token-store\.v2/);
  assert.doesNotMatch(encrypted, /gmail-access-secret|gmail-refresh-secret|private@example\.test/);
  assert.equal(fs.statSync(tokenPath).mode & 0o777, 0o600);
  assert.deepEqual(new OAuthTokenStore(tokenPath).read().gmail, gmail, 'a restarted store decrypts the same record');

  // F-043: a connection change notifies its listeners (disconnect, a new generation, the account becoming known), so
  // session evidence can end with it. A token refresh does not; a failing listener never blocks the store.
  const changes: string[] = [];
  const watched = new OAuthTokenStore(path.join(root, 'watched-oauth-tokens.json'));
  watched.onConnectionChanged(() => { throw Error('listener failure'); });
  const stop = watched.onConnectionChanged((provider) => changes.push(provider));
  const first = watched.saveNewConnection('gmail', { accessToken: 'a', connectedAt: 1_789_000_000_000 });
  const named = watched.updateIfCurrent('gmail', first, { accountEmail: 'private@example.test' })!;
  watched.updateIfCurrent('gmail', named, { accessToken: 'b', expiresAt: 1_789_003_600_000 });
  watched.clear('x');
  stop();
  watched.clear('gmail');
  assert.deepEqual(changes, ['gmail', 'gmail', 'x'], 'new generation and account resolution notify; a refresh does not; a removed listener is silent');

  const generationStore = new OAuthTokenStore(path.join(root, 'generation-oauth-tokens.json'));
  const firstConnection = generationStore.saveNewConnection('gmail', gmail);
  const sameMillisecondReconnect = generationStore.saveNewConnection('gmail', {
    ...gmail, accessToken: 'reconnected-token', accountEmail: 'new-account@example.test',
  });
  assert.equal(sameMillisecondReconnect.connectedAt, firstConnection.connectedAt + 1,
    'a reconnect completed in the same millisecond invalidates old approvals');
  assert.equal(generationStore.updateIfCurrent('gmail', firstConnection, { accessToken: 'late-refresh' }), null);
  const olderClockReconnect = generationStore.saveNewConnection('gmail', {
    ...gmail, accessToken: 'third-token', connectedAt: gmail.connectedAt - 1000,
  });
  assert.equal(olderClockReconnect.connectedAt, sameMillisecondReconnect.connectedAt + 1,
    'a backwards clock cannot reuse a prior connection generation');
  assert.equal(generationStore.updateIfCurrent('gmail', olderClockReconnect, { accessToken: 'refreshed-third-token' })?.connectedAt,
    olderClockReconnect.connectedAt, 'refresh preserves the active connection generation');

  const casStore = new OAuthTokenStore(path.join(root, 'cas-oauth-tokens.json'));
  casStore.save('gmail', gmail);
  assert.equal(casStore.updateIfCurrent('gmail', gmail, { accountEmail: 'resolved@example.test' })?.accountEmail,
    'resolved@example.test');
  assert.equal(casStore.updateIfCurrent('gmail', gmail, { accessToken: 'fresh-gmail-access' })?.accountEmail,
    'resolved@example.test', 'refresh preserves separately resolved account metadata');
  assert.equal(casStore.updateIfCurrent('gmail', gmail, { accessToken: 'late-duplicate-refresh' }), null,
    'a second refresh of the old access token cannot overwrite the winner');
  const beforeReconnect = casStore.read().gmail!;
  const replacement = { ...beforeReconnect, accessToken: 'replacement-account-access', connectedAt: beforeReconnect.connectedAt + 1 };
  casStore.save('gmail', replacement);
  assert.equal(casStore.updateIfCurrent('gmail', beforeReconnect, { accessToken: 'late-old-account-access' }), null,
    'late metadata or refresh work cannot resurrect the previous connection');
  assert.deepEqual(casStore.read().gmail, replacement);
  casStore.clear('gmail');
  assert.equal(casStore.updateIfCurrent('gmail', replacement, { accessToken: 'late-after-disconnect' }), null,
    'late work cannot undo disconnect');
  assert.equal(casStore.read().gmail, undefined);
  assert.throws(() => casStore.updateIfCurrent('gmail', gmail, { connectedAt: gmail.connectedAt + 1 }), /generation/);

  const beforeWrongKey = fs.readFileSync(tokenPath, 'utf8');
  process.env.GODS_EYE_VAULT_KEY = 'wrong-key';
  assert.throws(() => new OAuthTokenStore(tokenPath).read(), /authentication failed/);
  assert.equal(fs.readFileSync(tokenPath, 'utf8'), beforeWrongKey, 'key loss must not overwrite the encrypted store');
  process.env.GODS_EYE_VAULT_KEY = 'oauth-token-store-test-key';

  const tampered = JSON.parse(encrypted);
  tampered.ciphertext = `${tampered.ciphertext.slice(0, -2)}AA`;
  fs.writeFileSync(tokenPath, JSON.stringify(tampered), { mode: 0o600 });
  const beforeTamperedRead = fs.readFileSync(tokenPath, 'utf8');
  assert.throws(() => store.read(), /authentication failed/);
  assert.equal(fs.readFileSync(tokenPath, 'utf8'), beforeTamperedRead, 'tampering must not trigger destructive recovery');

  fs.writeFileSync(tokenPath, JSON.stringify({ gmail }), { mode: 0o600 });
  assert.deepEqual(store.read().gmail, gmail, 'a valid legacy token file remains readable');
  const migrated = fs.readFileSync(tokenPath, 'utf8');
  assert.match(migrated, /gods-eye\.oauth-token-store\.v2/);
  assert.doesNotMatch(migrated, /gmail-access-secret|gmail-refresh-secret|private@example\.test/);

  store.save('x', {
    accessToken: 'x-access-secret',
    connectedAt: gmail.connectedAt,
    username: 'private-handle',
  });
  assert.equal(store.read().gmail?.accountEmail, gmail.accountEmail);
  assert.equal(store.read().x?.username, 'private-handle');
  store.clear('gmail');
  assert.equal(store.read().gmail, undefined);
  assert.equal(store.read().x?.accessToken, 'x-access-secret');
  assert.doesNotMatch(fs.readFileSync(tokenPath, 'utf8'), /x-access-secret|private-handle/);

  const futureProvider = {
    accessToken: 'future-provider-secret',
    refreshToken: 'future-refresh-secret',
    connectedAt: gmail.connectedAt,
    providerSpecificField: { retained: true },
  };
  fs.writeFileSync(tokenPath, JSON.stringify({ gmail, reddit: futureProvider }), { mode: 0o600 });
  assert.deepEqual(store.read().gmail, gmail, 'legacy migration exposes supported providers');
  store.save('x', { accessToken: 'replacement-x-token', connectedAt: gmail.connectedAt });
  const withFutureProvider = JSON.parse(fs.readFileSync(tokenPath, 'utf8'));
  const decryptedPayload = JSON.parse(decryptLocalSecret(withFutureProvider, 'gods-eye.oauth-token-store.v2'));
  assert.deepEqual(decryptedPayload.reddit, futureProvider,
    'saving a known provider must preserve unknown provider tokens and metadata exactly');
  store.clear('gmail');
  const afterKnownClear = JSON.parse(decryptLocalSecret(
    JSON.parse(fs.readFileSync(tokenPath, 'utf8')), 'gods-eye.oauth-token-store.v2',
  ));
  assert.deepEqual(afterKnownClear.reddit, futureProvider,
    'clearing a known provider must not erase a future provider after restart');
  assert.doesNotMatch(fs.readFileSync(tokenPath, 'utf8'), /future-provider-secret|future-refresh-secret/);

  for (const invalidEnvelope of [
    { ...withFutureProvider, schema: 'gods-eye.oauth-token-store.v3' },
    { ...withFutureProvider, tag: undefined },
  ]) {
    const before = JSON.stringify(invalidEnvelope);
    fs.writeFileSync(tokenPath, before, { mode: 0o600 });
    assert.throws(() => store.read(), /unsupported or malformed/);
    assert.throws(() => store.save('gmail', gmail), /unsupported or malformed/);
    assert.equal(fs.readFileSync(tokenPath, 'utf8'), before,
      'unknown or damaged encrypted envelope must never be rewritten as an empty store');
  }
} finally {
  if (originalKey == null) delete process.env.GODS_EYE_VAULT_KEY;
  else process.env.GODS_EYE_VAULT_KEY = originalKey;
  fs.rmSync(root, { recursive: true, force: true });
}

console.log('OAuth token encryption, migration, restart, tamper, and key-loss contracts passed.');
