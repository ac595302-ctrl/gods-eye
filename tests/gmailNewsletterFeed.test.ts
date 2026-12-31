import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import Database from 'better-sqlite3';
import express, { type Request, type RequestHandler } from 'express';
import { encryptLocalSecret } from '../src/platform/workspace/server/workspaceStore';
import { ConnectorStore } from '../src/features/external-apps/server/connectors/connectorStore';
import { ConnectorGateway } from '../src/features/external-apps/server/connectors/gateway';
import { GmailReadConnectorDriver, GmailReadTransportError } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailReadDriver';
import type { GmailReadAuthorizationResolver, GmailReadTransport, GmailReadTransportResponse } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailReadDriver';
import { registerConnectorRoutes } from '../src/features/external-apps/server/connectors/routes';
import type { OperationContext, ProviderConnectionSnapshot } from '../src/features/external-apps/server/connectors/types';
import { createExternalAppsClient, ExternalAppsClientError } from '../src/features/external-apps/ui/client';

process.env.GODS_EYE_VAULT_KEY ||= 'gmail-newsletter-feed-test-key-only';

type FixtureMessage = {
  id: string;
  threadId: string;
  labelIds: string[];
  from: string;
  subject: string;
};

const fixtures: FixtureMessage[] = [
  { id: 'newsletter-1', threadId: 'thread-1', labelIds: ['Label_news'], from: 'Digest <NEWSLETTER@example.com>', subject: 'Daily brief' },
  { id: 'digest-2', threadId: 'thread-2', labelIds: ['Label_updates'], from: 'digest@example.com', subject: 'Product update' },
  { id: 'substring-sender', threadId: 'thread-3', labelIds: ['Label_news'], from: 'not-newsletter@example.com', subject: 'Must be omitted' },
  { id: 'wrong-label', threadId: 'thread-4', labelIds: ['Label_private'], from: 'newsletter@example.com', subject: 'Must be omitted' },
  { id: 'wrong-sender', threadId: 'thread-5', labelIds: ['Label_updates'], from: 'personal@example.com', subject: 'Must be omitted' },
  { id: 'system-label', threadId: 'thread-6', labelIds: ['INBOX'], from: 'newsletter@example.com', subject: 'Must be omitted' },
];

class NewsletterTransport implements GmailReadTransport {
  readonly calls: Array<{ path: string; params: URLSearchParams; signal?: AbortSignal }> = [];
  afterNextSearchList?: () => Promise<void> | void;
  holdMetadata = false;
  observedCancellation = false;

  async get(pathname: string, params: URLSearchParams, _token: string, signal?: AbortSignal): Promise<GmailReadTransportResponse> {
    this.calls.push({ path: pathname, params: new URLSearchParams(params), signal });
    if (signal?.aborted) throw new GmailReadTransportError('cancelled');
    if (pathname.endsWith('/labels')) {
      return { status: 200, payload: { labels: [
        { id: 'Label_news', name: 'Newsletters', type: 'user' },
        { id: 'Label_updates', name: 'Product updates', type: 'user' },
        { id: 'INBOX', name: 'INBOX', type: 'system' },
      ] } };
    }
    if (pathname.endsWith('/messages')) {
      // Deliberately return candidates outside the sender query; the server feed must recheck From.
      const maxResults = Number(params.get('maxResults'));
      const afterList = this.afterNextSearchList;
      this.afterNextSearchList = undefined;
      if (afterList) await afterList();
      return { status: 200, payload: { messages: fixtures.slice(0, maxResults).map(({ id, threadId }) => ({ id, threadId })) } };
    }
    const id = pathname.split('/').at(-1) || '';
    const fixture = fixtures.find((message) => message.id === id);
    if (!fixture) return { status: 404, payload: {} };
    if (this.holdMetadata) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 5_000);
        signal?.addEventListener('abort', () => {
          this.observedCancellation = true;
          clearTimeout(timer);
          resolve();
        }, { once: true });
      });
      if (signal?.aborted) throw new GmailReadTransportError('cancelled');
    }
    return {
      status: 200,
      payload: {
        id: fixture.id,
        threadId: fixture.threadId,
        labelIds: fixture.labelIds,
        internalDate: '1790000000000',
        snippet: 'PRIVATE_BODY_SNIPPET_SENTINEL',
        payload: {
          headers: [
            { name: 'From', value: fixture.from },
            { name: 'Subject', value: fixture.subject },
            { name: 'Date', value: 'Mon, 21 Sep 2026 10:00:00 +0000' },
          ],
          parts: [{ filename: 'PRIVATE_ATTACHMENT_SENTINEL', body: { attachmentId: 'private-attachment' } }],
        },
      },
    };
  }
}

const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-gmail-newsletter-feed-'));
const store = new ConnectorStore(path.join(tempDirectory, 'connectors.sqlite'));
let connection: ProviderConnectionSnapshot = {
  accountId: 'operator@example.com',
  generation: 'gmail-generation-1',
  scopes: ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.labels'],
};
const authorization: GmailReadAuthorizationResolver = {
  async resolve(context: OperationContext) {
    context.assertCurrentConnection();
    return {
      accessToken: 'fixture-access-token',
      accountEmail: connection.accountId,
      generation: context.connection.generation,
      scopes: connection.scopes,
    };
  },
};
const transport = new NewsletterTransport();
const readDriver = new GmailReadConnectorDriver(authorization, {
  assertReady() {},
  recordRateLimit() {},
}, transport);
const gateway = new ConnectorGateway({
  drivers: [readDriver],
  store,
  connection: (connectorId) => connectorId === 'gmail' ? connection : null,
  authenticate: (actor) => {
    const request = actor as Request;
    if (typeof request?.get !== 'function') return null;
    if (request.get('x-role') === 'operator') return { kind: 'operator' };
    if (request.get('x-role') === 'agent') return { kind: 'agent', grantScope: 'agent:fixture' };
    return null;
  },
});
const requireConnectorRead: RequestHandler = (req, res, next) => {
  if (req.get('x-role') === 'operator' || req.get('x-role') === 'agent') return next();
  res.status(401).json({ error: 'Fixture authentication required.' });
};
const requireOperatorMutation: RequestHandler = (req, res, next) => {
  if (req.get('x-role') === 'operator' && req.get('x-csrf') === 'fixture-valid') return next();
  res.status(403).json({ error: 'Operator mutation boundary required.' });
};

const app = express();
app.use(express.json());
registerConnectorRoutes(app, {
  gateway,
  store,
  requireConnectorRead,
  requireConnectorMutation: requireConnectorRead,
  requireOperatorMutation,
  ensureXConnection: async () => null,
});
const server = app.listen(0, '127.0.0.1');

try {
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const call = async (url: string, options: { method?: string; body?: unknown; role?: string; csrf?: boolean; signal?: AbortSignal } = {}) => {
    const response = await fetch(`${baseUrl}${url}`, {
      method: options.method || 'GET',
      headers: {
        'x-role': options.role || 'operator',
        ...(options.csrf ? { 'x-csrf': 'fixture-valid' } : {}),
        ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    return { status: response.status, cacheControl: response.headers.get('cache-control'), body: await response.json() as Record<string, unknown> };
  };

  const settingsPath = '/api/connectors/settings/gmail/newsletters';
  const feedPath = '/api/connectors/gmail/newsletters?limit=20';
  const defaultSettings = await call(settingsPath);
  assert.deepEqual(defaultSettings.body, {
    enabled: false,
    accountEmail: 'operator@example.com',
    connectionGeneration: 'gmail-generation-1',
    senders: [],
    labelIds: [],
  }, 'newsletter sharing is default-off and reports the bound account generation');
  assert.throws(() => store.setGmailNewsletterOptIn({
    accountId: 'operator@example.com', connectionGeneration: 'gmail-generation-1',
    senders: ['newsletter@example.com OR from:personal@example.com'], labelIds: [],
  }), /Invalid Gmail newsletter opt-in/, 'the durable store rejects query syntax even when called directly');
  assert.throws(() => store.setGmailNewsletterOptIn({
    accountId: 'operator@example.com', connectionGeneration: 'gmail-generation-1',
    senders: ['one@example.com', 'two@example.com', 'three@example.com'],
    labelIds: ['Label_one', 'Label_two', 'Label_three'],
  }), /Invalid Gmail newsletter opt-in/, 'the durable store enforces the bounded selector product');
  assert.equal((await call(settingsPath, { role: 'agent' })).status, 401, 'agents cannot read operator newsletter settings');
  assert.equal((await call(settingsPath, { method: 'PATCH', body: { enabled: true, senders: ['newsletter@example.com'], labelIds: [] } })).status, 403,
    'settings mutation requires the existing operator CSRF guard');
  assert.equal((await call(feedPath)).status, 403, 'an unconfigured feed cannot read Gmail');

  const disabledCapability = await call(settingsPath, {
    method: 'PATCH', csrf: true,
    body: { enabled: true, senders: ['newsletter@example.com'], labelIds: [] },
  });
  assert.equal(disabledCapability.status, 403, 'per-account opt-in cannot override the existing Gmail read capability');
  assert.equal(transport.calls.length, 0, 'sender-only opt-in does not query mailbox contents');

  const enabledRead = await call('/api/connectors/settings/gmail/read', {
    method: 'PATCH', csrf: true, body: { enabled: true },
  });
  assert.equal(enabledRead.status, 200);
  const systemLabel = await call(settingsPath, {
    method: 'PATCH', csrf: true,
    body: { enabled: true, senders: [], labelIds: ['INBOX'] },
  });
  assert.equal(systemLabel.status, 400, 'system labels such as INBOX cannot be used as a newsletter allowlist');

  const enabled = await call(settingsPath, {
    method: 'PATCH', csrf: true,
    body: {
      enabled: true,
      senders: ['NEWSLETTER@example.com', 'digest@example.com'],
      labelIds: ['Label_news', 'Label_updates'],
    },
  });
  assert.equal(enabled.status, 200);
  assert.deepEqual(enabled.body, {
    enabled: true,
    accountEmail: 'operator@example.com',
    connectionGeneration: 'gmail-generation-1',
    senders: ['newsletter@example.com', 'digest@example.com'],
    labelIds: ['Label_news', 'Label_updates'],
  }, 'sender addresses are normalized before the allowlist is persisted');
  const callsAfterConfig = transport.calls.length;
  assert.ok(callsAfterConfig > 0, 'selected user labels are verified against Gmail label metadata');
  assert.equal(transport.calls.some((call) => call.path.endsWith('/messages')), false,
    'configuring newsletter sharing never searches the mailbox');

  const feed = await call(feedPath);
  assert.equal(feed.status, 200);
  assert.equal(feed.cacheControl, 'no-store');
  assert.deepEqual(feed.body.items, [
    { id: 'digest-2', threadId: 'thread-2', subject: 'Product update', from: 'digest@example.com', receivedAt: new Date(1790000000000).toISOString() },
    { id: 'newsletter-1', threadId: 'thread-1', subject: 'Daily brief', from: 'newsletter@example.com', receivedAt: new Date(1790000000000).toISOString() },
  ], 'the feed requires both configured groups and returns only exact matches');
  const feedJson = JSON.stringify(feed.body);
  assert.equal(feedJson.includes('PRIVATE_BODY_SNIPPET_SENTINEL'), false);
  assert.equal(feedJson.includes('PRIVATE_ATTACHMENT_SENTINEL'), false);
  assert.equal(feedJson.includes('Label_private'), false);
  for (const item of feed.body.items as Array<Record<string, unknown>>) {
    assert.deepEqual(Object.keys(item).sort(), ['from', 'id', 'receivedAt', 'subject', 'threadId']);
  }
  const messageLists = transport.calls.filter((call) => call.path.endsWith('/messages'));
  assert.equal(messageLists.length, 4, 'OR within each allowlist is bounded by the configured selector product');
  assert.deepEqual(new Set(messageLists.map((call) => call.params.get('q'))), new Set(['from:newsletter@example.com', 'from:digest@example.com']));
  assert.ok(messageLists.every((call) => call.params.getAll('labelIds').length === 1
    && ['Label_news', 'Label_updates'].includes(call.params.get('labelIds') || '')),
  'every provider list request includes one configured user-label filter');

  const maxSelectorSettings = await call(settingsPath, {
    method: 'PATCH', csrf: true,
    body: {
      enabled: true,
      senders: [
        'newsletter@example.com', 'digest@example.com', 'third@example.com', 'fourth@example.com',
        'fifth@example.com', 'sixth@example.com', 'seventh@example.com', 'eighth@example.com',
      ],
      labelIds: [],
    },
  });
  assert.equal(maxSelectorSettings.status, 200);
  const beforeMaxSelectorFeed = transport.calls.length;
  const maxSelectorFeed = await call(feedPath);
  assert.equal(maxSelectorFeed.status, 200);
  const maxSelectorCalls = transport.calls.slice(beforeMaxSelectorFeed);
  const selectorListCalls = maxSelectorCalls.filter((entry) => entry.path === '/gmail/v1/users/me/messages');
  const candidateMetadataCalls = maxSelectorCalls.filter((entry) => /^\/gmail\/v1\/users\/me\/messages\/[^/]+$/.test(entry.path));
  assert.equal(selectorListCalls.length, 8, 'the maximum selector set performs one bounded list per selector');
  assert.equal(candidateMetadataCalls.length, 24, 'ceil(20 / 8) caps metadata candidates at three per selector');
  assert.equal(maxSelectorCalls.length, 32, 'eight list plus 24 metadata calls bound worst-case network fan-in');
  assert.ok(selectorListCalls.every((entry) => entry.params.get('maxResults') === '3'));
  assert.ok((maxSelectorFeed.body.items as unknown[]).length <= 20);

  let concurrentOptOutStatus = 0;
  transport.afterNextSearchList = async () => {
    const optOut = await call(settingsPath, {
      method: 'PATCH', csrf: true,
      body: { enabled: false, senders: [], labelIds: [] },
    });
    concurrentOptOutStatus = optOut.status;
  };
  const beforeMidFanInOptOut = transport.calls.length;
  const midFanInOptOut = await call(feedPath);
  assert.equal(concurrentOptOutStatus, 200, 'the concurrent opt-out succeeds while a selector is in flight');
  assert.equal(midFanInOptOut.status, 403, 'the feed stops after the in-flight selector observes opt-out');
  assert.equal((midFanInOptOut.body as { code?: string }).code, 'newsletter_opt_in_required');
  const midFanInCalls = transport.calls.slice(beforeMidFanInOptOut);
  assert.equal(midFanInCalls.filter((entry) => entry.path === '/gmail/v1/users/me/messages').length, 1,
    'no subsequent selector starts a Gmail list request after opt-out');
  assert.equal(midFanInCalls.filter((entry) => /^\/gmail\/v1\/users\/me\/messages\/[^/]+$/.test(entry.path)).length, 3,
    'only the first selector’s already-in-flight bounded metadata reads complete');

  const restoreOptIn = await call(settingsPath, {
    method: 'PATCH', csrf: true,
    body: {
      enabled: true,
      senders: [
        'newsletter@example.com', 'digest@example.com', 'third@example.com', 'fourth@example.com',
        'fifth@example.com', 'sixth@example.com', 'seventh@example.com', 'eighth@example.com',
      ],
      labelIds: [],
    },
  });
  assert.equal(restoreOptIn.status, 200);

  const beforeReconnect = transport.calls.length;
  connection = { ...connection, generation: 'gmail-generation-2' };
  const staleGeneration = await call(feedPath);
  assert.equal(staleGeneration.status, 403, 'a reconnect invalidates the previous account-generation opt-in');
  assert.equal((staleGeneration.body as { code?: string }).code, 'newsletter_opt_in_required');
  assert.equal(transport.calls.length, beforeReconnect, 'stale opt-in causes no Gmail read');

  const reconsent = await call(settingsPath, {
    method: 'PATCH', csrf: true,
    body: { enabled: true, senders: ['newsletter@example.com'], labelIds: ['Label_news'] },
  });
  assert.equal(reconsent.status, 200, 'the new connection generation requires a fresh, explicit opt-in');
  store.setGmailNewsletterOptIn({
    accountId: 'old-account@example.com', connectionGeneration: 'old-generation',
    senders: ['old-newsletter@example.com'], labelIds: [],
  });
  const beforeCapabilityOff = transport.calls.length;
  store.setGmailReadsEnabled(false);
  assert.equal((await call(feedPath)).status, 403, 'the per-account setting cannot bypass a later capability disable');
  assert.equal(transport.calls.length, beforeCapabilityOff, 'disabled capability prevents provider I/O');
  assert.deepEqual((await call(settingsPath)).body, {
    enabled: false,
    accountEmail: 'operator@example.com',
    connectionGeneration: 'gmail-generation-2',
    senders: [],
    labelIds: [],
  }, 'turning Gmail reads off clears the newsletter opt-in atomically');
  assert.equal(store.getGmailNewsletterOptIn('old-account@example.com', 'old-generation'), null,
    'turning Gmail reads off clears stored opt-ins for disconnected/stale accounts too');
  store.setGmailReadsEnabled(true);
  assert.equal((await call(feedPath)).status, 403, 'turning Gmail reads back on does not silently restore newsletter sharing');
  const afterReenableSettings = await call(settingsPath);
  assert.equal((afterReenableSettings.body as { enabled: boolean }).enabled, false);
  assert.equal(transport.calls.length, beforeCapabilityOff, 'restoring the capability does not cause provider I/O without renewed consent');

  const clientCalls: Array<{ input: string; init?: RequestInit }> = [];
  const client = createExternalAppsClient(async (input, init) => {
    clientCalls.push({ input: String(input), init });
    if (String(input).startsWith('/api/connectors/settings/gmail/newsletters')) {
      return new Response(JSON.stringify({ enabled: true, accountEmail: 'operator@example.com', connectionGeneration: 'gmail-generation-2', senders: ['newsletter@example.com'], labelIds: ['Label_news'] }));
    }
    if (String(input).startsWith('/api/connectors/gmail/newsletters')) {
      return new Response(JSON.stringify({ items: [{ id: 'newsletter-1', threadId: 'thread-1', subject: 'Brief', from: 'newsletter@example.com', receivedAt: '2026-09-21T10:00:00.000Z' }] }));
    }
    throw new Error('Unexpected client path.');
  });
  const settings = await client.gmailNewsletterSettings();
  assert.equal(settings.enabled, true);
  const updatedSettings = await client.setGmailNewsletterSettings({ enabled: true, senders: ['newsletter@example.com'], labelIds: ['Label_news'] });
  assert.equal(updatedSettings.connectionGeneration, 'gmail-generation-2');
  const clientFeed = await client.gmailNewsletters({ limit: 20 });
  assert.equal(clientFeed.items[0].from, 'newsletter@example.com');
  assert.deepEqual(clientCalls.map((call) => call.input), [
    '/api/connectors/settings/gmail/newsletters',
    '/api/connectors/settings/gmail/newsletters',
    '/api/connectors/gmail/newsletters?limit=20',
  ]);
  assert.equal(clientCalls[1].init?.method, 'PATCH');
  await assert.rejects(client.gmailNewsletters({ limit: 21 }), (error: unknown) => error instanceof ExternalAppsClientError);

  const leakingClient = createExternalAppsClient(async () => new Response(JSON.stringify({ items: [{
    id: 'newsletter-1', threadId: 'thread-1', subject: 'Brief', from: 'newsletter@example.com', receivedAt: '2026-09-21T10:00:00.000Z',
    snippet: 'must be rejected by the typed client',
  }] })));
  await assert.rejects(leakingClient.gmailNewsletters({ limit: 20 }), (error: unknown) =>
    error instanceof ExternalAppsClientError && error.code === 'invalid_response');

  await call(settingsPath, {
    method: 'PATCH', csrf: true,
    body: { enabled: true, senders: ['newsletter@example.com'], labelIds: ['Label_news'] },
  });
  transport.holdMetadata = true;
  const callsBeforeCancellation = transport.calls.length;
  const abort = new AbortController();
  const pending = fetch(`${baseUrl}/api/connectors/gmail/newsletters?limit=10`, {
    headers: { 'x-role': 'operator' }, signal: abort.signal,
  });
  for (let attempt = 0; attempt < 100 && !transport.calls.slice(callsBeforeCancellation).some((call) => call.signal); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.ok(transport.calls.slice(callsBeforeCancellation).some((call) => call.signal), 'the HTTP cancellation signal reaches the Gmail transport');
  abort.abort();
  await assert.rejects(pending);
  for (let attempt = 0; attempt < 100 && !transport.observedCancellation; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(transport.observedCancellation, true, 'client cancellation aborts in-flight Gmail metadata reads');

  const corruptStore = new Database(store.path);
  try {
    const malformedSelection = JSON.stringify({ senders: ['newsletter@example.com OR from:personal@example.com'], labelIds: ['Label_news'] });
    const envelope = JSON.stringify(encryptLocalSecret(
      malformedSelection,
      'gods-eye.connector-gmail-newsletter.v1:operator@example.com:gmail-generation-2',
    ));
    corruptStore.prepare(`
      UPDATE connector_gmail_newsletter_opt_in SET selection_envelope = ? WHERE account_id = ?
    `).run(envelope, 'operator@example.com');
  } finally {
    corruptStore.close();
  }
  assert.throws(() => store.getGmailNewsletterOptIn('operator@example.com', 'gmail-generation-2'),
    /Stored Gmail newsletter opt-in is invalid/, 'the durable read boundary fails closed on malformed persisted selectors');

  console.log('Gmail newsletter feed enforces generation-bound opt-in, exact selectors, content-free projection, and cancellation.');
} finally {
  server.close();
  await once(server, 'close');
  store.close();
  fs.rmSync(tempDirectory, { recursive: true, force: true });
}
