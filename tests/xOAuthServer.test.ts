import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { OAuthTokenStore } from '../src/features/external-apps/server/oauth/oauthTokenStore';

const root = path.resolve(import.meta.dirname, '..');
const dir = mkdtempSync(path.join(tmpdir(), 'gods-eye-x-oauth-server-'));
const port = 43000 + Math.floor(Math.random() * 6000);
const origin = `http://127.0.0.1:${port}`;
const redirectUri = `${origin}/auth/x/callback`;
const logPath = path.join(dir, '.data/x-oauth-test-exchanges.json');
const readExchanges = (): Array<Record<string, string>> => existsSync(logPath) ? JSON.parse(readFileSync(logPath, 'utf8')) : [];
const refreshLogPath = path.join(dir, '.data/x-oauth-test-refreshes.json');
const readRefreshes = (): Array<Record<string, string>> => existsSync(refreshLogPath) ? JSON.parse(readFileSync(refreshLogPath, 'utf8')) : [];
const previousVaultKey = process.env.GODS_EYE_VAULT_KEY;

function startServer(callback = redirectUri) {
  const child = spawn(process.execPath, [
    '--import', import.meta.resolve('tsx'),
    '--import', pathToFileURL(path.join(root, 'tests/fixtures/xOAuthProviderFixture.mjs')).href,
    path.join(root, 'server.ts'),
  ], {
    cwd: dir,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(port),
      GODS_EYE_X_OAUTH_TEST_FIXTURE: '1',
      GODS_EYE_DATA_DIR: path.join(dir, '.data'),
      GODS_EYE_CONNECTOR_DB: path.join(dir, '.data/connectors.sqlite'),
      GODS_EYE_WORKSPACE_DB: path.join(dir, 'workspace.sqlite'),
      GODS_EYE_WORLD_MEMORY_DIR: path.join(dir, 'world-memory'),
      APP_URL: origin,
      X_REDIRECT_URI: callback,
      VITE_X_CLIENT_ID: 'fixture-x-client',
      X_CLIENT_SECRET: 'fixture-x-secret',
      GODS_EYE_ADMIN_TOKEN: 'fixture-x-admin-token-0123456789abcdef',
      GODS_EYE_VAULT_KEY: 'fixture-x-vault-key-0123456789abcdef',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let output = '';
  child.stdout.on('data', value => { output = (output + String(value)).slice(-6000); });
  child.stderr.on('data', value => { output = (output + String(value)).slice(-6000); });
  return { child, getOutput: () => output };
}

async function waitForServer(processInfo: ReturnType<typeof startServer>) {
  const deadline = Date.now() + 45_000;
  while (!processInfo.getOutput().includes('Server running on') && Date.now() < deadline) {
    if (processInfo.child.exitCode !== null) throw new Error(`Isolated X OAuth server exited: ${processInfo.getOutput()}`);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.match(processInfo.getOutput(), /Server running on/);
}

async function stopServer(child: ReturnType<typeof startServer>['child']) {
  if (child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise<void>(resolve => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 5000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
    if (child.exitCode !== null) { clearTimeout(timer); resolve(); }
  });
}

function getErrorCode(html: string) {
  const block = html.match(/<script nonce="[^"]+" id="oauth-result-data" type="application\/json">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(block, 'OAuth result should include its inert JSON payload');
  return JSON.parse(block).eventPayload.error as string;
}

let server: ReturnType<typeof startServer> | undefined;
try {
  server = startServer();
  await waitForServer(server);

  // The optional Spaces permission is asked for only when the operator ticks it on the connect step.
  {
    const response = await fetch(`${origin}/auth/x/start?spaces=1`, { redirect: 'manual', headers: { 'x-gods-eye-admin-token': 'fixture-x-admin-token-0123456789abcdef' } });
    assert.equal(response.status, 302);
    assert.equal(new URL(response.headers.get('location') || '').searchParams.get('scope'), 'tweet.read users.read follows.read offline.access space.read');
  }
  const begin = async () => {
    const response = await fetch(`${origin}/auth/x/start`, {
      redirect: 'manual', headers: { 'x-gods-eye-admin-token': 'fixture-x-admin-token-0123456789abcdef' },
    });
    assert.equal(response.status, 302);
    const authorization = new URL(response.headers.get('location') || '');
    assert.equal(authorization.origin, 'https://x.com');
    assert.equal(authorization.searchParams.get('redirect_uri'), redirectUri);
    assert.equal(authorization.searchParams.get('scope'), 'tweet.read users.read follows.read offline.access');
    assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
    const setCookie = response.headers.getSetCookie()[0];
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Lax/);
    assert.match(setCookie, /Max-Age=600/);
    assert.doesNotMatch(setCookie, /Domain=/);
    return {
      state: authorization.searchParams.get('state') || '',
      challenge: authorization.searchParams.get('code_challenge') || '',
      cookie: setCookie.split(';')[0],
    };
  };
  const callback = (flow: { state: string; cookie: string }, options: { includeCookie?: boolean; error?: string; code?: string } = {}) => {
    const query = new URLSearchParams({ state: flow.state });
    if (options.error) query.set('error', options.error);
    else query.set('code', options.code || 'fixture-success');
    return fetch(`${origin}/auth/x/callback?${query}`, {
      headers: options.includeCookie === false ? {} : { Cookie: flow.cookie },
    });
  };

  const first = await begin();
  const other = await begin();
  assert.match(first.state, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(first.state, other.state);
  assert.notEqual(first.cookie, other.cookie);

  const missingBinding = await callback(first, { includeCookie: false });
  assert.equal(missingBinding.status, 400);
  assert.equal(getErrorCode(await missingBinding.text()), 'x_oauth_expired');
  assert.equal(readExchanges().length, 0, 'missing binding must not exchange the provider code');

  const wrongCookie = `${first.cookie.split('=')[0]}=${'A'.repeat(43)}`;
  for (const cookie of [wrongCookie, other.cookie]) {
    const wrongBinding = await fetch(`${origin}/auth/x/callback?${new URLSearchParams({ state: first.state, code: 'fixture-success' })}`, {
      headers: { Cookie: cookie },
    });
    assert.equal(wrongBinding.status, 400);
    assert.equal(getErrorCode(await wrongBinding.text()), 'x_oauth_expired');
  }
  assert.equal(readExchanges().length, 0, 'wrong binding must not exchange the provider code');

  const success = await callback(first);
  assert.equal(success.status, 200);
  const html = await success.text();
  assert.match(html, /X_AUTH_SUCCESS/);
  const connectedStatus = await fetch(`${origin}/api/integrations/x/status`, {
    headers: { 'x-gods-eye-admin-token': 'fixture-x-admin-token-0123456789abcdef' },
  });
  assert.equal(connectedStatus.status, 200);
  const connectedData = await connectedStatus.json();
  assert.equal(connectedData.accountId, '123456789012345678');
  assert.equal(connectedData.username, 'fixture_x');
  const connectorHeaders = { 'x-gods-eye-admin-token': 'fixture-x-admin-token-0123456789abcdef' };
  const xReadSetting = await fetch(`${origin}/api/connectors/settings/x/read`, { headers: connectorHeaders });
  assert.equal(xReadSetting.status, 200);
  assert.deepEqual(await xReadSetting.json(), { readEnabled: false, followingEnabled: false },
    'connecting X does not implicitly activate provider reads');
  const disabledProbe = await fetch(`${origin}/api/integrations/oauth-health?probe=1`, { headers: connectorHeaders });
  assert.equal(disabledProbe.status, 200);
  assert.deepEqual((await disabledProbe.json()).x.probe,
    { attempted: false, skipped: 'capability_disabled' },
    'an explicit health check cannot override the X read switch');
  const disabledRead = await fetch(`${origin}/api/integrations/x/events?mode=home&limit=5`, { headers: connectorHeaders });
  assert.equal(disabledRead.status, 403, 'the legacy X route stays disabled until explicit operator activation');
  const enableXReads = await fetch(`${origin}/api/connectors/settings/x/read`, {
    method: 'PATCH',
    headers: { ...connectorHeaders, 'content-type': 'application/json' },
    body: JSON.stringify({ enabled: true }),
  });
  assert.equal(enableXReads.status, 200);
  assert.deepEqual(await enableXReads.json(), { readEnabled: true, followingEnabled: true });
  const statusRevision = await fetch(origin + '/api/integrations/x/status', { headers: connectorHeaders });
  const settingsRevision = await fetch(origin + '/api/connectors/settings/x/read', {
    headers: { ...connectorHeaders, 'X-GE-X-Read-Revision': 'request' },
  });
  const { readRevision } = await statusRevision.json();
  assert.match(readRevision, /^[a-f0-9]{64}$/);
  assert.equal((await settingsRevision.json()).readRevision, readRevision);
  const searchResponse = await fetch(`${origin}/api/integrations/x/search?query=fixture&limit=10`, { headers: connectorHeaders });
  assert.equal(searchResponse.status, 200);
  const searchBody = await searchResponse.json();
  assert.equal(searchBody.results.length, 1);
  assert.equal(searchBody.results[0].url, 'https://x.com/fixture_author/status/2000001');
  assert.equal(searchBody.diagnostics.query, 'fixture -is:retweet lang:en');
  const followingResponse = await fetch(`${origin}/api/integrations/x/following?limit=10`, { headers: connectorHeaders });
  assert.equal(followingResponse.status, 200);
  const followingBody = await followingResponse.json();
  assert.equal(followingBody.users[0].username, 'fixture_follow');
  assert.deepEqual(followingBody.meta, { result_count: 1, next_token: 'following_cursor' });
  assert.deepEqual(followingBody.rateLimit, { limit: '1500', remaining: '1499', reset: '1800000300' });
  assert.doesNotMatch(html, /fixture-x-access-token|fixture-x-refresh-token|fixture-x-secret/);
  assert.equal(readExchanges().length, 1);
  assert.equal(createHash('sha256').update(readExchanges()[0].code_verifier).digest('base64url'), first.challenge);
  assert.equal(readExchanges()[0].redirect_uri, redirectUri);
  assert.equal(JSON.parse(readFileSync(logPath, 'utf8'))[0].client_id, 'fixture-x-client');

  process.env.GODS_EYE_VAULT_KEY = 'fixture-x-vault-key-0123456789abcdef';
  const tokenStore = new OAuthTokenStore(path.join(dir, '.data/oauth-tokens.json'));
  const firstGeneration = tokenStore.read().x?.connectedAt;
  assert.ok(firstGeneration);

  const reconnectFlow = await begin();
  const reconnect = await callback(reconnectFlow);
  assert.equal(reconnect.status, 200);
  const secondGeneration = tokenStore.read().x?.connectedAt;
  assert.ok(secondGeneration && secondGeneration > firstGeneration,
    'a completed X reconnect gets a newer generation even if both callbacks finish in one clock tick');
  assert.equal(readExchanges().length, 2);

  // Two concurrent reads of an expired connection must use one refresh of its rotating token.
  const expired = tokenStore.read().x;
  assert.ok(expired?.accountId && expired.refreshToken);
  tokenStore.save('x', { ...expired, expiresAt: Date.now() - 1000 });
  const readEvents = () => fetch(`${origin}/api/integrations/x/events?mode=home&limit=5`, {
    headers: { 'x-gods-eye-admin-token': 'fixture-x-admin-token-0123456789abcdef' },
  });
  const [firstRead, secondRead] = await Promise.all([readEvents(), readEvents()]);
  assert.equal(firstRead.status, 200);
  assert.equal(secondRead.status, 200);
  const firstReadBody = await firstRead.json();
  const secondReadBody = await secondRead.json();
  assert.equal(firstReadBody.events[0].id, 'x-home-2000001');
  assert.equal(firstReadBody.events[0].metadata.x.username, 'fixture_author');
  assert.equal(firstReadBody.events[0].metadata.x.profileImageUrl, null,
    'the gateway projection does not add profile-image data omitted by its provider request');
  assert.deepEqual(firstReadBody.diagnostics.home.rateLimit,
    { limit: '900', remaining: '899', reset: '1800000300' });
  assert.equal(secondReadBody.events[0].id, 'x-home-2000001');
  assert.equal(readRefreshes().length, 1, 'only one rotating-token refresh reaches the provider');
  assert.equal(tokenStore.read().x?.refreshToken, 'fixture-x-rotated-refresh-token');
  assert.equal(tokenStore.read().x?.connectedAt, secondGeneration,
    'the existing CAS refresh rotates credentials without changing the X connection generation');

  const replay = await callback(first);
  assert.equal(replay.status, 400);
  assert.equal(getErrorCode(await replay.text()), 'x_oauth_expired');
  assert.equal(readExchanges().length, 2, 'a replay cannot make a second provider request');

  const deniedFlow = await begin();
  const denied = await callback(deniedFlow, { error: 'access_denied' });
  assert.equal(denied.status, 400);
  assert.equal(getErrorCode(await denied.text()), 'x_oauth_denied');
  assert.equal(readExchanges().length, 2, 'denial does not reach the token endpoint');
  assert.equal((await callback(deniedFlow)).status, 400, 'denied state is consumed');

  const restartFlow = await begin();
  await stopServer(server.child);
  server = startServer();
  await waitForServer(server);
  const afterRestart = await callback(restartFlow);
  assert.equal(afterRestart.status, 400);
  assert.equal(getErrorCode(await afterRestart.text()), 'x_oauth_expired');
  assert.equal(readExchanges().length, 2, 'process restart fails closed before any provider request');

  await stopServer(server.child);
  server = startServer(`https://missing-oauth-${Date.now()}.trycloudflare.com/auth/x/callback`);
  await waitForServer(server);
  const offlineHealth = await fetch(`${origin}/api/integrations/oauth-health`, { headers: connectorHeaders });
  assert.equal(offlineHealth.status, 200);
  const offlineX = (await offlineHealth.json()).x;
  assert.equal(offlineX.ready, false);
  assert.match(offlineX.issues.join(' '), /callback hostname no longer resolves/);
  const offlineStart = await fetch(`${origin}/auth/x/start`, { redirect: 'manual', headers: connectorHeaders });
  assert.equal(offlineStart.status, 503, 'a direct OAuth start refuses an offline temporary callback');
  assert.equal(getErrorCode(await offlineStart.text()), 'x_callback_unavailable');
  assert.equal(readExchanges().length, 2, 'an offline callback cannot reach the provider');
} finally {
  // The currently assigned process can be the restarted child.
  if (server) await stopServer(server.child);
  if (previousVaultKey === undefined) delete process.env.GODS_EYE_VAULT_KEY;
  else process.env.GODS_EYE_VAULT_KEY = previousVaultKey;
  rmSync(dir, { recursive: true, force: true });
}

console.log('X OAuth server routes preserve redirect/scopes and enforce browser-bound one-time PKCE without live provider access.');
