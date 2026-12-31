import {readBootstrapComposition} from './bootstrapComposition';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (relativePath: string) => fs.readFileSync(path.join(root, relativePath), 'utf8');

const serverSource = readBootstrapComposition() + '\n' + read('src/features/ask-ai/server/providerStateRuntime.ts') + '\n' + read('src/server/bootstrap/errorBoundary.ts');
const aiRoutesSource = read('src/features/ask-ai/server/providerRoutes.ts');
const intelSource = read('src/features/intel-search/ui/index.tsx');
const intelBridgeSource = read('src/features/intel-search/runtime/execution/intelSearchBridge.ts');
const performanceSource = read('scripts/performanceBudget.mjs');
const workspaceRoutesSource = read('src/platform/workspace/server/workspaceRoutes.ts');

assert.match(serverSource, /getWorkspaceDb\(\)\.prepare\("SELECT 1 AS ready"\)/, 'health must probe the configured workspace database');
assert.match(serverSource, /registerReleaseStatusRoutes\(app,/, 'server retains the extracted status owner at its original middleware position');
assert.match(read('src/features/release/server/statusRoutes.ts'), /\{ name: 'ai', ok: Object.values\(config.models\).some\(Boolean\), required: false \}/, 'AI configuration must remain an optional health capability');
assert.match(serverSource, /error\?\.type === "entity\.too\.large"/, 'oversized JSON must have an explicit 413 path');
assert.match(serverSource, /"Malformed JSON request body"/, 'malformed JSON must have an explicit 400 response');
assert.match(serverSource, /res\.setHeader\("Retry-After", retryAfterHeader/, 'ordinary provider 429 responses must forward Retry-After');
assert.match(serverSource, /retryAfterMs: cooldown \?[^\n]+: retryAfterMs \|\| undefined/, 'ordinary 429 responses must retain retryAfterMs');
assert.match(serverSource, /registerAIProviderRoutes\(app,/, 'root retains AI registration at its original guarded position');
assert.match(aiRoutesSource, /inspectSemanticEmbeddingProviderPayload\(contents\)/,
  'embedding requests must have a route-level chunk and UTF-8 payload budget');
assert.match(aiRoutesSource, /abortSignal: requestController\.signal/,
  'embedding provider work must inherit client-disconnect and deadline cancellation');
const cooldownResponder = serverSource.slice(
  serverSource.indexOf('function sendAIProviderCooldown'),
  serverSource.indexOf('function sendAIProviderError'),
);
assert.doesNotMatch(cooldownResponder, /error: cooldown\.reason|providerReason: cooldown\.reason/,
  'persisted provider cooldown responses must not expose raw upstream error text');


assert.match(intelSource, /data-module-state="foundation"/, 'Intel Search must declare the bounded foundation state.');
assert.match(intelSource, /data-runtime-authority="host-research-gateway"/, 'Intel Search runtime authority belongs to the restricted host gateway.');
assert.doesNotMatch(intelSource, /executeAlcoV5Search|executeAlcoHarnessSearch|compileSwarmManifest|intelRuntimeClient|useIntelSearchStore/,
  'the inactive Intel Search page must not regain the retired execution stack.');
assert.match(intelBridgeSource, /performs no model, search, browser, memory, Swarm/,
  'feature handoffs must fail closed while Intel Search is inactive.');
assert.doesNotMatch(intelBridgeSource, /executeAlcoV5Search|executeAlcoHarnessSearch|compileSwarmManifest|intelRuntimeClient|useIntelSearchStore/,
  'the inactive Intel Search bridge must not regain runtime dependencies.');

assert.match(performanceSource, /\^App-/, 'performance budgets must match the emitted App chunk');
assert.match(workspaceRoutesSource, /deps\.safeExternalFetch\(webhook\.url/,
  'webhook execution must pass through the server SSRF/redirect guard');
assert.match(workspaceRoutesSource, /\{ timeoutMs: 8_000, maxRedirects: 0 \}/,
  'credential-bearing webhook headers must never be forwarded across redirects');
assert.doesNotMatch(workspaceRoutesSource, /await fetch\(webhook\.url/);

const emptySuite = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-empty-tests-'));
try {
  const result = spawnSync(process.execPath, ['scripts/runTests.mjs'], {
    cwd: root,
    env: { ...process.env, GODS_EYE_TESTS_DIR: emptySuite },
    encoding: 'utf8',
  });
  assert.equal(result.status, 1, 'zero discovered tests must fail the test command');
  assert.match(`${result.stdout}\n${result.stderr}`, /false-green test run/);
} finally {
  fs.rmSync(emptySuite, { recursive: true, force: true });
}

const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-phase0-server-'));
const port = 41_000 + Math.floor(Math.random() * 7_000);
const runtimeAdminToken = '5d33dc5fbf9f486b95b7fa622343931b0f361e59db34463d';
const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
  cwd: root,
  env: {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(port),
    JSON_BODY_LIMIT: '64kb',
    GODS_EYE_ADMIN_TOKEN: runtimeAdminToken,
    GODS_EYE_VAULT_KEY: 'ecb59b9e2c964389a43dbcac7db53dfb7868da13f2624d0a',
    GODS_EYE_WORKSPACE_DB: path.join(runtimeDir, 'workspace.sqlite'),
    GODS_EYE_DATA_DIR: runtimeDir,
    GODS_EYE_CONNECTOR_DB: path.join(runtimeDir, 'connectors.sqlite'),
    GODS_EYE_WORLD_MEMORY_DIR: path.join(runtimeDir, 'world-memory'),
    X_CONSUMER_SECRET: '',
    X_API_SECRET: '',
    TWITTER_CONSUMER_SECRET: '',
    X_CLIENT_SECRET: '',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let serverOutput = '';
child.stdout.on('data', (chunk) => { serverOutput += String(chunk); });
child.stderr.on('data', (chunk) => { serverOutput += String(chunk); });

try {
  // A cold tsx boot compiles the complete production route graph before the
  // listener is announced. On lower-power CI/macOS runners this now sits close
  // to 20 seconds, so retain a bounded but non-flaky startup allowance.
  const deadline = Date.now() + 45_000;
  while (!serverOutput.includes('Server running on') && Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited before startup:\n${serverOutput}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.match(serverOutput, /Server running on/, `server did not start:\n${serverOutput}`);

  const health = await fetch(`http://127.0.0.1:${port}/api/health`).then(async (response) => ({
    status: response.status,
    csp: response.headers.get('content-security-policy'),
    body: await response.json() as any,
  }));
  assert.equal(health.status, 200);
  assert.match(health.csp || '', /default-src 'self'/, 'runtime responses must emit the production CSP');
  assert.match(health.csp || '', /object-src 'none'/, 'runtime CSP must disable plugin content');
  assert.match(health.csp || '', /frame-ancestors 'self'/, 'runtime CSP must constrain embedding');
  assert.equal(health.body.checks.find((check: any) => check.name === 'workspace-sqlite')?.ok, true);
  assert.equal(health.body.checks.find((check: any) => check.name === 'ai')?.required, false);
  assert.equal(health.body.status, 'ok', 'missing optional AI keys must not make the server unhealthy');

  const oversizedEmbeddingBatch = await fetch(`http://127.0.0.1:${port}/api/ai/embed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-gods-eye-admin-token': runtimeAdminToken },
    body: JSON.stringify({ contents: Array.from({ length: 49 }, () => ({ parts: [{ text: 'bounded fixture' }] })) }),
  });
  assert.equal(oversizedEmbeddingBatch.status, 413, 'route budget must reject excessive chunks before provider/key lookup');
  assert.equal((await oversizedEmbeddingBatch.json() as any).code, 'EMBEDDING_INPUT_BUDGET_EXCEEDED');

  const callbackInjection = '</p><svg onload=alert("oauth-callback-injection")>';
  for (const [callbackPath, expectedCode] of [
    ['/auth/google/callback', 'gmail_oauth_expired'],
    // This provider-controlled callback has no browser-bound X flow proof.
    // It must be rejected before a claimed provider denial is considered.
    ['/auth/x/callback', 'x_oauth_expired'],
  ] as const) {
    const query = new URLSearchParams({
      error: 'access_denied',
      error_description: callbackInjection,
      state: 'provider-controlled-state',
    });
    const callback = await fetch(`http://127.0.0.1:${port}${callbackPath}?${query}`);
    assert.equal(callback.status, 400);
    const html = await callback.text();
    const nonce = callback.headers.get('content-security-policy')?.match(/script-src[^;]*'nonce-([^']+)'/)?.[1];
    assert.ok(nonce, `${callbackPath} must receive a per-response script nonce`);
    assert.equal(html.split(`nonce="${nonce}"`).length - 1, 2,
      `${callbackPath} must apply its CSP nonce to inert data and executable script blocks`);
    assert.doesNotMatch(html, /<svg onload/i, `${callbackPath} must not reflect provider markup`);
    assert.doesNotMatch(html, /oauth-callback-injection/, `${callbackPath} must not return raw provider error text`);
    assert.match(html, new RegExp(`"error":"${expectedCode}"`), `${callbackPath} must return an allowlisted error code`);
  }

  const logSecrets = {
    crc_token: 'crc-secret-never-log',
    code: 'oauth-code-never-log',
    state: 'oauth-state-never-log',
    access_token: 'access-token-never-log',
    refresh_token: 'refresh-token-never-log',
    error_description: 'provider-error-never-log',
  };
  const failedCallback = await fetch(`http://127.0.0.1:${port}/auth/x/webhook?${new URLSearchParams(logSecrets)}`);
  assert.equal(failedCallback.status, 503, 'missing CRC secret must produce a logged failing auth request');
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.match(serverOutput, /"event":"slow_or_failed_request"/);
  assert.match(serverOutput, /"path":"\/auth\/x\/webhook"/);
  for (const secret of Object.values(logSecrets)) {
    assert.doesNotMatch(serverOutput, new RegExp(secret), `request logs must not contain ${secret}`);
  }

  const ingest = await fetch(`http://127.0.0.1:${port}/api/world-memory/ingest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-gods-eye-admin-token': runtimeAdminToken },
    body: JSON.stringify({
      packet: {
        id: 'runtime-test-source',
        title: 'Runtime import evidence',
        sourceApp: 'neural-map-test',
        sourceKind: 'app_data',
        scopeKey: 'appdata',
        text: 'Alpha supplied evidence supports Beta through a documented logistics route.',
        entities: ['Alpha', 'Beta'],
      },
    }),
  });
  assert.equal(ingest.status, 201, await ingest.text());

  const exportedBundle = await fetch(`http://127.0.0.1:${port}/api/world-memory/export?sourceApp=neural-map-test`, {
    headers: { 'x-gods-eye-admin-token': runtimeAdminToken },
  }).then((response) => response.json() as any);
  assert.equal(exportedBundle.version, 1);
  assert.equal(exportedBundle.sources.length, 1);

  const importedBundle = await fetch(`http://127.0.0.1:${port}/api/world-memory/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-gods-eye-admin-token': runtimeAdminToken },
    body: JSON.stringify({ bundle: exportedBundle, replace: false, defaultDatasetId: 'runtime-import-test' }),
  });
  assert.equal(importedBundle.status, 200, await importedBundle.text());

  const scopedGraph = await fetch(`http://127.0.0.1:${port}/api/world-memory/graph?sourceIds=runtime-test-source&limit=100`, {
    headers: { 'x-gods-eye-admin-token': runtimeAdminToken },
  }).then((response) => response.json() as any);
  assert.ok(scopedGraph.graph.nodes.length >= 2, 'source-scoped graph import must remain queryable');

  const malformed = await fetch(`http://127.0.0.1:${port}/api/config/keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-gods-eye-admin-token': runtimeAdminToken },
    body: '{"updates":',
  });
  assert.equal(malformed.status, 400);
  assert.deepEqual(await malformed.json(), { error: 'Malformed JSON request body' });

  const oversized = await fetch(`http://127.0.0.1:${port}/api/config/keys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-gods-eye-admin-token': runtimeAdminToken },
    body: JSON.stringify({ value: 'x'.repeat(70 * 1024) }),
  });
  assert.equal(oversized.status, 413);
  assert.deepEqual(await oversized.json(), { error: 'JSON request body is too large' });
} finally {
  child.kill('SIGTERM');
  await new Promise<void>((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 5_000).unref();
  });
  fs.rmSync(runtimeDir, { recursive: true, force: true });
}

console.log('phase0RuntimeServer.test.ts passed');
