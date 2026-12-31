import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const dir = mkdtempSync(path.join(tmpdir(), 'gods-eye-google-server-'));
const port = 43000 + Math.floor(Math.random() * 6000);
const origin = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, [
  '--import', import.meta.resolve('tsx'),
  '--import', pathToFileURL(path.join(root, 'tests/fixtures/googleOAuthProviderFixture.mjs')).href,
  path.join(root, 'server.ts'),
], {
  cwd: dir,
  env: {
    ...process.env, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(port),
    GODS_EYE_OAUTH_TEST_FIXTURE: '1',
    GODS_EYE_DATA_DIR: path.join(dir, '.data'),
    GODS_EYE_CONNECTOR_DB: path.join(dir, '.data/connectors.sqlite'),
    GODS_EYE_WORKSPACE_DB: path.join(dir, 'workspace.sqlite'),
    GODS_EYE_WORLD_MEMORY_DIR: path.join(dir, 'world-memory'),
    APP_URL: origin, GOOGLE_REDIRECT_URI: `${origin}/auth/google/callback`,
    VITE_GOOGLE_CLIENT_ID: 'fixture-google-client', GOOGLE_CLIENT_SECRET: 'fixture-google-secret',
  }, stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
child.stdout.on('data', value => { output = (output + String(value)).slice(-6000); });
child.stderr.on('data', value => { output = (output + String(value)).slice(-6000); });
const logPath = path.join(dir, '.data/oauth-test-exchanges.json');
const readExchanges = (): Array<Record<string, string>> => existsSync(logPath) ? JSON.parse(readFileSync(logPath, 'utf8')) : [];
try {
  const deadline = Date.now() + 45_000;
  while (!output.includes('Server running on') && Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Isolated OAuth server exited: ${output}`);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.match(output, /Server running on/);
  const begin = async () => {
    const response = await fetch(`${origin}/auth/google/start`, { redirect: 'manual' });
    assert.equal(response.status, 302);
    const url = new URL(response.headers.get('location')!);
    assert.equal(url.origin, 'https://accounts.google.com');
    return { state: url.searchParams.get('state')!, challenge: url.searchParams.get('code_challenge')!, cookie: response.headers.getSetCookie()[0].split(';')[0] };
  };
  const callback = (state: string, cookie: string, code = 'fixture-success') => fetch(`${origin}/auth/google/callback?${new URLSearchParams({ state, code })}`, { headers: cookie ? { Cookie: cookie } : {} });
  const flow = await begin();
  assert.equal((await callback(flow.state, '')).status, 400);
  assert.equal(readExchanges().length, 0, 'unbound callback cannot reach the token endpoint');
  const success = await callback(flow.state, flow.cookie);
  assert.equal(success.status, 200);
  const html = await success.text();
  assert.match(html, /GMAIL_AUTH_SUCCESS/);
  assert.doesNotMatch(html, /fixture-access|fixture-refresh|fixture-google-secret/);
  assert.equal(readExchanges().length, 1);
  assert.equal(createHash('sha256').update(readExchanges()[0].code_verifier).digest('base64url'), flow.challenge);
  assert.equal(readExchanges()[0].redirect_uri, `${origin}/auth/google/callback`);
  const tokenPath = path.join(dir, '.data/oauth-tokens.json');
  const tokensBefore = readFileSync(tokenPath, 'utf8');
  assert.equal(JSON.parse(tokensBefore).schema, 'gods-eye.oauth-token-store.v2');
  assert.doesNotMatch(tokensBefore, /fixture-access|fixture-refresh|fixture@example\.test/);
  assert.equal((await callback(flow.state, flow.cookie)).status, 400);
  assert.equal(readExchanges().length, 1);
  const rejected = await begin();
  const failure = await callback(rejected.state, rejected.cookie, 'fixture-failure');
  assert.equal(failure.status, 400);
  const errorHtml = await failure.text();
  assert.match(errorHtml, /gmail_oauth_failed/);
  assert.doesNotMatch(errorHtml, /synthetic-private-provider-error/);
  assert.equal(readFileSync(tokenPath, 'utf8'), tokensBefore, 'failed exchange must preserve the prior account');
  assert.equal((await callback(rejected.state, rejected.cookie)).status, 400);
  assert.equal(readExchanges().length, 2, 'failed exchange also consumes state; restart is explicit');
} finally {
  child.kill('SIGTERM');
  await new Promise<void>(resolve => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 5000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
    if (child.exitCode !== null) { clearTimeout(timer); resolve(); }
  });
  rmSync(dir, { recursive: true, force: true });
}
console.log('Actual Google OAuth server routes passed isolated success, PKCE exchange, failure, account preservation and replay checks.');
