import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { OAuthTokenStore } from '../src/features/external-apps/server/oauth/oauthTokenStore';
import { ConnectorStore } from '../src/features/external-apps/server/connectors/connectorStore';

const root = path.resolve(import.meta.dirname, '..');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-gmail-approval-routes-'));
const dataDir = path.join(directory, 'data');
const logFile = path.join(directory, 'provider-writes.jsonl');
const readLogFile = path.join(directory, 'provider-reads.jsonl');
const port = 43000 + Math.floor(Math.random() * 6000);
const baseUrl = `http://127.0.0.1:${port}`;
const vaultKey = crypto.randomBytes(32).toString('hex');
const adminToken = crypto.randomBytes(32).toString('hex');
const priorVaultKey = process.env.GODS_EYE_VAULT_KEY;
process.env.GODS_EYE_VAULT_KEY = vaultKey;
const scope = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.compose',
].join(' ');
new OAuthTokenStore(path.join(dataDir, 'oauth-tokens.json')).save('gmail', {
  accessToken: 'fixture-access-token',
  accountEmail: 'fixture@example.test',
  connectedAt: Date.now(),
  expiresAt: Date.now() + 3_600_000,
  scope,
});
if (priorVaultKey === undefined) delete process.env.GODS_EYE_VAULT_KEY;
else process.env.GODS_EYE_VAULT_KEY = priorVaultKey;

let child: ChildProcess | undefined;
let output = '';
let productionMode = false;
function providerWrites() {
  return fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as { path: string; id: string }) : [];
}
function providerReads() {
  return fs.existsSync(readLogFile) ? fs.readFileSync(readLogFile, 'utf8').trim().split('\n').filter(Boolean) : [];
}
async function start(production = false) {
  productionMode = production;
  output = '';
  child = spawn(process.execPath, [
    '--import', import.meta.resolve('tsx'),
    '--import', pathToFileURL(path.join(root, 'tests/fixtures/gmailApprovalProviderFixture.mjs')).href,
    path.join(root, 'server.ts'),
  ], {
    cwd: directory,
    env: {
      ...process.env, NODE_ENV: production ? 'production' : 'development', HOST: '127.0.0.1', PORT: String(port),
      DISABLE_HMR: 'true', GODS_EYE_DATA_DIR: dataDir,
      GODS_EYE_CONNECTOR_DB: path.join(dataDir, 'connectors.sqlite'),
      GODS_EYE_WORKSPACE_DB: path.join(directory, 'workspace.sqlite'),
      GODS_EYE_WORLD_MEMORY_DIR: path.join(directory, 'world-memory'),
      GODS_EYE_VAULT_KEY: vaultKey,
      GODS_EYE_ADMIN_TOKEN: production ? adminToken : '',
      GODS_EYE_GMAIL_APPROVAL_FIXTURE: '1', GODS_EYE_GMAIL_APPROVAL_LOG: logFile,
      GODS_EYE_GMAIL_APPROVAL_READ_LOG: readLogFile,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (chunk) => { output = (output + String(chunk)).slice(-8_000); });
  child.stderr?.on('data', (chunk) => { output = (output + String(chunk)).slice(-8_000); });
  const deadline = Date.now() + 45_000;
  while (!output.includes('Server running on') && Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Isolated Gmail server exited: ${output}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.match(output, /Server running on/, `Gmail server did not start: ${output}`);
}
async function stop() {
  if (!child) return;
  child.kill('SIGTERM');
  if (child.exitCode === null) await Promise.race([once(child, 'exit'), new Promise((resolve) => setTimeout(resolve, 5_000))]);
  if (child.exitCode === null) child.kill('SIGKILL');
  child = undefined;
}
async function request(url: string, method = 'GET', body?: unknown, headers: Record<string,string> = {}) {
  const response = await fetch(`${baseUrl}${url}`, {
    method,
    headers: { ...headers, 'Content-Type': 'application/json', 'Origin': baseUrl, 'Sec-Fetch-Site': 'same-origin',
      ...(productionMode ? { Authorization: `Bearer ${adminToken}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}

try {
  await start();
  const sendInput = { to: ['reader@example.test'], subject: 'Approval test', text: 'Only send after approval.' };
  assert.deepEqual((await request('/api/connectors/settings/gmail')).body, { sendEnabled: false, draftEnabled: false });
  assert.equal((await request('/api/deliveries/gmail/send', 'POST', { ...sendInput, requestKey: 'disabled-by-default' })).status, 403);
  assert.equal((await request('/api/connectors/settings/gmail', 'PATCH', { enabled: true })).status, 200);
  assert.equal((await request('/api/deliveries/gmail/send', 'POST', sendInput)).status, 400);
  assert.equal(providerWrites().length, 0);
  const first = await request('/api/deliveries/gmail/send', 'POST', { ...sendInput, requestKey: 'live-send-1' });
  assert.equal(first.status, 202);
  assert.equal(first.body.status, 'awaiting_approval');
  const approvalId = first.body.approvalId as string;
  assert.match(approvalId, /^approval_[a-f0-9-]{36}$/);
  assert.equal(providerWrites().length, 0, 'proposal cannot call Gmail');
  const replay = await request('/api/deliveries/gmail/send', 'POST', { ...sendInput, requestKey: 'live-send-1' });
  assert.equal(replay.body.approvalId, approvalId);
  assert.equal(providerWrites().length, 0);
  assert.equal((await request('/api/deliveries/gmail/send', 'POST', { ...sendInput, subject: 'changed', requestKey: 'live-send-1' })).status, 409);
  await stop();
  await start();
  const persisted = await request(`/api/connectors/approvals/${approvalId}`);
  assert.equal(persisted.body.status, 'pending');
  assert.equal(typeof persisted.body.previewDigest, 'string');
  const decision = await request(`/api/connectors/approvals/${approvalId}/decide`, 'POST', {
    decision: 'approve', previewDigest: persisted.body.previewDigest,
  });
  assert.equal(decision.body.status, 'approved');
  assert.equal(providerWrites().length, 1);
  const sent = await request(`/api/deliveries/gmail/approvals/${approvalId}`);
  assert.equal(sent.body.status, 'sent');
  assert.equal(sent.body.messageId, providerWrites()[0].id);
  const afterApprovalReplay = await request('/api/deliveries/gmail/send', 'POST', { ...sendInput, requestKey: 'live-send-1' });
  assert.equal(afterApprovalReplay.body.status, 'sent');
  assert.equal(providerWrites().length, 1, 'replay after restart cannot send twice');

  const draft = await request('/api/gmail/drafts', 'POST', { requestKey: 'live-draft-1', subject: 'Safe draft', text: 'Draft only' });
  assert.equal(draft.status, 202);
  assert.equal(providerWrites().length, 1);
  const draftReview = await request(`/api/connectors/approvals/${draft.body.approvalId}`);
  const draftDecision = await request(`/api/connectors/approvals/${draft.body.approvalId}/decide`, 'POST', {
    decision: 'approve', previewDigest: draftReview.body.previewDigest,
  });
  assert.equal(draftDecision.body.status, 'approved');
  assert.equal((await request(`/api/deliveries/gmail/approvals/${draft.body.approvalId}`)).body.status, 'draft_saved');
  assert.equal(providerWrites().filter((write) => write.path === '/drafts').length, 1);

  const reply = await request('/api/gmail/reply', 'POST', { requestKey: 'live-reply-1', messageId: 'fixture-source-1', text: 'A safe reply' });
  assert.equal(reply.status, 202);
  assert.equal(providerWrites().length, 2, 'reply preparation is read-only');
  assert.equal(providerReads().length, 1);
  const replyReview = await request(`/api/connectors/approvals/${reply.body.approvalId}`);
  const replyAction = (replyReview.body.preview as { action?: { threadId?: string; recipients?: { to?: string[] } } }).action;
  assert.equal(replyAction?.threadId, 'fixture-original-thread');
  assert.equal(replyAction?.recipients?.to?.[0], 'source@example.test');
  assert.equal((await request(`/api/connectors/approvals/${reply.body.approvalId}/decide`, 'POST', { decision: 'deny' })).body.status, 'denied');
  assert.equal(providerWrites().length, 2, 'denied reply cannot call Gmail');

  assert.equal((await request('/api/connectors/settings/gmail', 'PATCH', { enabled: false })).status, 200);
  assert.equal((await request('/api/deliveries/gmail/send', 'POST', { ...sendInput, requestKey: 'disabled-send' })).status, 403);
  assert.equal((await request('/api/gmail/reply', 'POST', { requestKey: 'disabled-reply', messageId: 'fixture-source-2', text: 'No read when off' })).status, 403);
  assert.equal(providerReads().length, 1, 'disabled reply cannot fetch the source message');
  assert.equal(providerWrites().length, 2);
  assert.deepEqual((await request('/api/connectors/settings/gmail/read')).body,
    { readEnabled: false, labelsEnabled: false }, 'Gmail reads require a separate explicit operator choice');
  assert.equal((await request('/api/integrations/gmail/status')).body.connectorReadEnabled, false);
  const disabledProbe = await request('/api/integrations/oauth-health?probe=1');
  assert.equal(disabledProbe.status, 200);
  assert.deepEqual((disabledProbe.body.google as { probe: unknown }).probe,
    { attempted: false, skipped: 'capability_disabled' },
    'an explicit health check cannot override the Gmail read switch');
  assert.equal(providerReads().length, 1, 'disabled health probe cannot read Gmail');
  const legacyListUrl = '/api/integrations/gmail/messages?limit=1&summaryOnly=1';
  assert.equal((await request(legacyListUrl)).status, 403, 'legacy list cannot bypass the read switch');
  assert.equal((await request('/api/integrations/gmail/messages/fixture-source-1')).status, 403,
    'legacy full-message read cannot bypass the read switch');
  assert.equal(providerReads().length, 1, 'disabled compatibility routes do not fetch provider data');
  const readInput = { operationId: 'gmail.search', input: { limit: 1 } };
  const beforeEnabledReads = providerReads().length;
  assert.equal((await request('/api/connectors/invoke', 'POST', readInput)).status, 403);
  assert.equal(providerReads().length, beforeEnabledReads, 'disabled reads cannot reach Gmail');
  assert.equal((await request('/api/connectors/settings/gmail/read', 'PATCH', { enabled: true })).status, 200);
  assert.equal((await request('/api/integrations/gmail/status')).body.connectorReadEnabled, true);
  const gatewayRead = await request('/api/connectors/invoke', 'POST', readInput);
  assert.equal(gatewayRead.status, 200);
  assert.equal(gatewayRead.body.status, 'completed');
  assert.equal(((gatewayRead.body.result as { messages: Array<{ id: string }> }).messages)[0]?.id, 'fixture-a-mail-1');
  assert.equal((await request(legacyListUrl)).status, 200, 'the compatibility route remains available after explicit activation');
  assert.equal(providerWrites().length, 2, 'read activation must not enable Gmail writes');
  assert.equal((await request('/api/connectors/settings/gmail/read', 'PATCH', { enabled: false })).status, 200);
  assert.equal((await request('/api/integrations/gmail/status')).body.connectorReadEnabled, false);
  assert.equal((await request('/api/connectors/invoke', 'POST', readInput)).status, 403);
  const readsBeforeDisabledCache = providerReads().length;
  assert.equal((await request(legacyListUrl)).status, 403, 'turning reads off also revokes a warm legacy cache');
  assert.equal(providerReads().length, readsBeforeDisabledCache);
  await stop();
  await start();
  assert.deepEqual((await request('/api/connectors/settings/gmail')).body, { sendEnabled: false, draftEnabled: false },
    'operator switch must survive restart');
  assert.deepEqual((await request('/api/connectors/settings/gmail/read')).body,
    { readEnabled: false, labelsEnabled: false }, 'disabled read choice must survive restart');
  await stop();

  // In protected deployment mode, a scoped agent key reaches only the
  // connector gateway. It cannot satisfy admin authentication elsewhere.
  process.env.GODS_EYE_VAULT_KEY = vaultKey;
  const store = new ConnectorStore(path.join(dataDir, 'connectors.sqlite'));
  store.setGmailWritesEnabled(true);
  store.setGmailReadsEnabled(true);
  store.setGrant('agent:fixture', 'gmail', 'gmail.send', {});
  const agentKey = store.createAgentKey('agent:fixture', 'Isolated approval route test').credential;
  store.close();
  if (priorVaultKey === undefined) delete process.env.GODS_EYE_VAULT_KEY;
  else process.env.GODS_EYE_VAULT_KEY = priorVaultKey;

  await start(true);
  const agentHeaders = { Authorization: `Bearer ${agentKey}`, 'Content-Type': 'application/json' };
  const agentProposal = await fetch(`${baseUrl}/api/connectors/invoke`, {
    method: 'POST', headers: agentHeaders,
    body: JSON.stringify({ operationId: 'gmail.send', input: { kind: 'send', ...sendInput }, requestKey: 'agent-live-send-1' }),
  });
  assert.equal(agentProposal.status, 202);
  assert.equal((await agentProposal.json() as { status: string }).status, 'pending_approval');
  assert.equal(providerWrites().length, 2, 'agent proposal does not call Gmail');
  assert.equal((await fetch(`${baseUrl}/api/config/keys`, { headers: agentHeaders })).status, 401,
    'agent key cannot reach unrelated admin APIs');
  assert.equal((await fetch(`${baseUrl}/api/connectors/approvals`, { headers: agentHeaders })).status, 401,
    'agent key cannot list operator approvals');
  assert.equal((await fetch(`${baseUrl}/api/connectors/settings/gmail/read`, { headers: agentHeaders })).status, 401,
    'agent key cannot inspect the operator Gmail read switch');
  assert.equal((await fetch(`${baseUrl}/api/connectors/settings/gmail/read`, {
    method: 'PATCH', headers: agentHeaders, body: JSON.stringify({ enabled: true }),
  })).status, 401, 'agent key cannot enable private mailbox reads');

  // The legacy list endpoint must not share cached/private results between
  // OAuth generations, even when the query and process are unchanged.
  const listUrl = '/api/integrations/gmail/messages?limit=1&summaryOnly=1';
  const firstAccountList = await request(listUrl);
  assert.equal(firstAccountList.status, 200);
  assert.equal((firstAccountList.body.events as Array<{ id: string }>)[0]?.id, 'gmail-fixture-a-mail-1');
  const firstAccountStatus = (await request('/api/integrations/gmail/status')).body;
  assert.equal(firstAccountStatus.accountId, 'fixture@example.test');
  assert.match(String(firstAccountStatus.writeOwner), /^[a-f0-9]{64}$/);
  assert.notEqual(firstAccountStatus.writeOwner, firstAccountStatus.mailboxKey);
  assert.ok(firstAccountStatus.connectionGeneration, 'Gmail status exposes a reconnect generation for client-side scoping');
  const fullMessage = await request('/api/integrations/gmail/messages/fixture-source-1');
  assert.equal(fullMessage.status, 200);
  assert.equal(fullMessage.body.accountId, firstAccountStatus.accountId);
  assert.equal(fullMessage.body.connectionGeneration, firstAccountStatus.connectionGeneration,
    'full-message response carries the exact connection generation used for its provider read');
  const selection = fullMessage.body.gmailSelection as Record<string, string>;
  assert.equal(selection.mailboxKey, firstAccountStatus.mailboxKey);
  assert.equal(selection.messageId, 'fixture-source-1');
  assert.equal(selection.threadId, 'fixture-original-thread');
  assert.match(selection.mailboxKey, /^[a-f0-9]{64}$/);
  assert.match(selection.revision, /^[a-f0-9]{64}$/);
  const readsAfterFirstList = providerReads().length;
  assert.equal((await request('/api/integrations/gmail/messages/fixture-source-1', 'GET', undefined, {
    'X-GE-Mailbox': 'wrong-account',
  })).status, 409, 'a stale Reader selection is rejected');
  assert.equal(providerReads().length, readsAfterFirstList, 'a stale Reader must never reach the provider');
  assert.equal((await request(listUrl)).body.cache, 'memory');
  assert.equal(providerReads().length, readsAfterFirstList, 'same-connection replay may use the cache');

  process.env.GODS_EYE_VAULT_KEY = vaultKey;
  new OAuthTokenStore(path.join(dataDir, 'oauth-tokens.json')).saveNewConnection('gmail', {
    accessToken: 'fixture-b-access-token', accountEmail: 'b@example.test', connectedAt: Date.now(),
    expiresAt: Date.now() + 3_600_000, scope,
  });
  if (priorVaultKey === undefined) delete process.env.GODS_EYE_VAULT_KEY;
  else process.env.GODS_EYE_VAULT_KEY = priorVaultKey;
  const staleDirect = await request('/api/deliveries/gmail/send', 'POST',
    { ...sendInput, requestKey: 'stale-interactive', execution: 'direct' }, { 'X-GE-Gmail-Owner': String(firstAccountStatus.writeOwner) });
  assert.equal(staleDirect.status, 409);
  assert.equal(staleDirect.body.code, 'connection_changed');
  assert.equal(providerWrites().length, 2);
  const secondAccountList = await request(listUrl);
  assert.equal(secondAccountList.status, 200);
  assert.equal((secondAccountList.body.events as Array<{ id: string }>)[0]?.id, 'gmail-fixture-b-mail-1');
  assert.equal(secondAccountList.body.cache, 'fresh');
  assert.equal(providerReads().length, readsAfterFirstList + 2, 'new generation must fetch its own list and detail');
  assert.equal((await request('/api/integrations/gmail/disconnect', 'POST')).status, 200);
  assert.equal((await request(listUrl)).status, 401, 'disconnect cannot expose either cached mailbox');
} finally {
  await stop();
  fs.rmSync(directory, { recursive: true, force: true });
}
console.log('Live Gmail send, draft and reply routes share approval and survive restart without direct provider writes.');
