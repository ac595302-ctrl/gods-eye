import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express, { type RequestHandler } from 'express';
import { ConnectorStore } from '../src/features/external-apps/server/connectors/connectorStore';
import { ConnectorGateway } from '../src/features/external-apps/server/connectors/gateway';
import { ConnectorError } from '../src/features/external-apps/server/connectors/types';
import { GmailLegacyBridge } from '../src/features/external-apps/server/connectors/gmailLegacyBridge';
import { GmailConnectorHost } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailHost';
import { registerGmailLegacyRoutes, type GmailRouteDependencies } from '../src/features/external-apps/server/gmailLegacyRoutes';

process.env.GODS_EYE_VAULT_KEY ||= 'synthetic-gmail-composition';
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gmail-composition-'));
const store = new ConnectorStore(path.join(directory, 'connectors.sqlite'));
const scope = ['send', 'compose', 'readonly'].map(name => 'https://www.googleapis.com/auth/gmail.' + name).join(' ');
const a = { accessToken: 'local-A', accountEmail: 'first@example.test', connectedAt: 10, scope };
const b = { ...a, accessToken: 'local-B', accountEmail: 'second@example.test' };
let token = a;
let authorizations = 0;
let onAuth: (() => void) | undefined;
let onRead: (() => void) | undefined;
const writes: string[] = [], reads: string[] = [];
const host = new GmailConnectorHost({
  currentToken: () => token,
  validToken: async () => {
    authorizations++;
    await Promise.resolve();
    onAuth?.();
    return token;
  },
  resolveAccountEmail: async current => current.accountEmail!,
  readRevision: () => store.gmailReadRevision(),
  assertReadReady() {}, assertWriteReady() {}, recordReadRateLimit() {}, recordProviderError() {},
  readTransport: { async get(_endpoint, _query, accessToken) {
    reads.push(accessToken);
    await Promise.resolve();
    onRead?.();
    return { status: 200, payload: { threadId: 'source-thread', payload: { headers: [
      { name: 'Subject', value: 'Synthetic source' }, { name: 'From', value: 'sender@example.test' },
    ] } } };
  } },
  fetchImpl: async (_url, init) => {
    writes.push(new Headers(init?.headers).get('Authorization') || '');
    return Response.json({ id: 'synthetic-receipt-' + writes.length });
  },
});
const gateway = new ConnectorGateway({ drivers: [host.driver], store, connection: () => host.connection(),
  authenticate: () => ({ kind: 'operator' }) });
const bridge = new GmailLegacyBridge(gateway, store, host);
const allow: RequestHandler = (_req, _res, next) => next();
const app = express();
app.use(express.json());
// Only local test transports used by these endpoints are provided.
const routeFixture: Partial<GmailRouteDependencies> = {
  requireSensitiveRead: allow, requireLocalMutation: allow, requireGmailMutation: allow,
  gmailConnector: host, gmailLegacyBridge: bridge, connectorStore: store,
  gmailAuthStatus: () => ({ connected: true, accountId: token.accountEmail, accountEmail: token.accountEmail,
    connectionGeneration: String(token.connectedAt), needsReauth: false, scopes: [], missingScopes: [] }),
  gmailProposalKey: req => req.body.requestKey,
  sendGmailApprovalError: (res, error) => res.status(error instanceof ConnectorError && error.code === 'connection_changed' ? 409 : 400)
    .json({ error: String(error) }),
};
registerGmailLegacyRoutes(app, routeFixture as GmailRouteDependencies);
const server = app.listen(0, '127.0.0.1');
try {
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = 'http://127.0.0.1:' + address.port;
  const status = async () => await (await fetch(base + '/api/integrations/gmail/status')).json() as { writeOwner?: string; mailboxKey?: string };
  const send = '/api/deliveries/gmail/send', draft = '/api/gmail/drafts', reply = '/api/gmail/reply';
  const post = async (route: string, headers: Record<string, string>, requestKey = 'fixture-direct', direct = true) => {
    const response = await fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ requestKey, execution: direct ? 'direct' : undefined, text: 'Synthetic note',
        ...(route === reply ? { messageId: 'fixture-source' } : { to: ['recipient@example.test'] }) }) });
    const body = await response.json() as { status?: string; error?: string };
    assert.ok([200, 202, 409].includes(response.status), JSON.stringify(body));
    return body.status || response.status;
  };
  store.setGmailReadsEnabled(true);
  store.setGmailWritesEnabled(false);
  const initial = await status();
  assert.ok(initial.writeOwner && initial.mailboxKey && initial.writeOwner !== initial.mailboxKey);
  const owner = { 'X-GE-Gmail-Owner': initial.writeOwner };
  const selection = { ...owner, 'X-GE-Mailbox': initial.mailboxKey };
  for (const route of [send, draft, reply]) assert.equal(await post(route, {}), 409);
  assert.equal(await post(reply, owner), 409, 'direct reply must carry its read selection');
  for (token of [b, { ...a, connectedAt: 11 }]) {
    assert.notEqual((await status()).writeOwner, initial.writeOwner);
    for (const route of [send, draft, reply]) assert.equal(await post(route, selection), 409);
  }
  assert.equal(authorizations, 0, 'reject stale and missing owners before OAuth or reply lookup');
  token = a;
  onAuth = () => { token = b; };
  assert.equal(await post(reply, selection), 409, 'account replacement during reply bootstrap');
  assert.equal(reads.length, 0);
  for (const route of [send, draft]) {
    token = a;
    assert.equal(await post(route, owner), 409, 'replacement during bridge preflight');
  }
  assert.equal(store.isCapabilityEnabled('gmail', 'gmail.send'), false);
  assert.equal(store.isCapabilityEnabled('gmail', 'gmail.draft'), false);
  token = a;
  onAuth = undefined;
  onRead = () => { token = b; };
  assert.equal(await post(reply, selection), 409, 'rotation after reading source headers');
  assert.deepEqual(reads, ['local-A']);
  assert.deepEqual(writes, []);
  token = a;
  onRead = undefined;
  assert.equal(await post(reply, selection, 'reply-key'), 'sent');
  assert.equal(await post(reply, selection, 'reply-key'), 'sent', 'idempotent receipt');
  token = b;
  assert.equal(await post(reply, selection, 'reply-key'), 409, 'no retry under replacement');
  token = a;
  store.setGmailReadsEnabled(false);
  store.setGmailReadsEnabled(true);
  assert.equal(await post(reply, selection), 409);
  assert.equal(await post(draft, selection), 409, 'cannot save an old reply as a new draft after re-enabling');
  assert.deepEqual(writes, ['Bearer local-A']);
  store.setGmailReadsEnabled(false);
  token = { ...a, scope: a.scope.split(' ').slice(0, 2).join(' ') };
  assert.deepEqual(await status().then(result => [result.writeOwner, result.mailboxKey]), [initial.writeOwner, undefined]);
  assert.equal(await post(send, owner, 'write-only-send'), 'sent');
  assert.equal(await post(draft, owner, 'write-only-draft'), 'draft_saved');
  assert.equal(await post(draft, {}, 'reviewed-report', false), 'awaiting_approval');
  assert.deepEqual(writes, Array(3).fill('Bearer local-A'));
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
}
