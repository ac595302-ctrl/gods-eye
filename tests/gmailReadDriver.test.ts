import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConnectorStore } from '../src/features/external-apps/server/connectors/connectorStore';
import { ConnectorGateway } from '../src/features/external-apps/server/connectors/gateway';
import { GmailConnectorDriver } from '../src/features/external-apps/server/connectors/drivers/gmail/gmailDriver';
import {
  FetchGmailReadTransport,
  GmailReadConnectorDriver,
  GmailReadTransportError,
  type GmailReadAuthorizationResolver,
  type GmailReadTransport,
  type GmailReadTransportResponse,
} from '../src/features/external-apps/server/connectors/drivers/gmail/gmailReadDriver';
import { ConnectorError } from '../src/features/external-apps/server/connectors/types';
import type { OperationContext, Principal, ProviderConnectionSnapshot } from '../src/features/external-apps/server/connectors/types';

process.env.GODS_EYE_VAULT_KEY ||= 'gmail-read-driver-test-key-only';

interface RecordedRequest { path: string; params: URLSearchParams; accessToken: string }

class FakeGmailTransport implements GmailReadTransport {
  readonly calls: RecordedRequest[] = [];
  handler: (path: string, params: URLSearchParams) => GmailReadTransportResponse = () => ({ status: 200, payload: {} });

  async get(path: string, params: URLSearchParams, accessToken: string): Promise<GmailReadTransportResponse> {
    this.calls.push({ path, params: new URLSearchParams(params), accessToken });
    return this.handler(path, new URLSearchParams(params));
  }
}

function providerMessage(
  id: string,
  threadId: string,
  labelIds: string[],
  options: { snippet?: string; plain?: string; html?: string; attachment?: string; privateField?: string } = {},
) {
  const plain = options.plain ?? 'plain-body-sentinel';
  const html = options.html ?? '<p>html-body-sentinel</p>';
  return {
    id,
    threadId,
    labelIds,
    internalDate: '1790000000000',
    snippet: options.snippet ?? 'safe-snippet',
    payload: {
      mimeType: 'multipart/mixed',
      headers: [
        { name: 'From', value: 'Sender <sender@example.com>' },
        { name: 'Subject', value: 'Fixture subject' },
        { name: 'Date', value: 'Mon, 21 Sep 2026 10:00:00 +0000' },
      ],
      parts: [
        { mimeType: 'text/plain', body: { data: Buffer.from(plain).toString('base64url') } },
        { mimeType: 'text/html', body: { data: Buffer.from(html).toString('base64url') } },
        { filename: 'private.txt', mimeType: 'text/plain', body: { data: Buffer.from(options.attachment ?? 'attachment-sentinel').toString('base64url') } },
      ],
    },
    providerPrivateField: options.privateField ?? 'raw-provider-field-sentinel',
  };
}

const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-gmail-read-driver-'));
const store = new ConnectorStore(path.join(tempDirectory, 'connectors.sqlite'));
const operatorActor = Object.freeze({ subject: 'gmail-read-operator' });
const agentActor = Object.freeze({ subject: 'gmail-read-agent' });
const agent: Principal = { kind: 'agent', grantScope: 'agent:gmail-read', agentLabel: 'read-test-agent' };
const token = 'gmail-read-secret-access-token';
let connection: ProviderConnectionSnapshot = {
  accountId: 'person@example.com',
  generation: 'gmail-generation-1',
  scopes: ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.labels'],
};
let reconnectDuringResolve = false;
let authorizationResolutions = 0;
const transport = new FakeGmailTransport();
let readBlocked = false;
let recordedRetryAfterMs: number | undefined;
const cooldown = {
  assertReady() { if (readBlocked) throw new Error('Read cooldown active.'); },
  recordRateLimit(retryAfterMs?: number) { recordedRetryAfterMs = retryAfterMs; },
};
const authorization: GmailReadAuthorizationResolver = {
  async resolve(context: OperationContext) {
    authorizationResolutions += 1;
    context.assertCurrentConnection();
    const generation = context.connection.generation;
    if (reconnectDuringResolve) {
      reconnectDuringResolve = false;
      connection = { ...connection, generation: 'gmail-generation-2' };
    }
    return {
      accessToken: token,
      accountEmail: connection.accountId,
      generation,
      scopes: [...connection.scopes],
    };
  },
};
const readDriver = new GmailReadConnectorDriver(authorization, cooldown, transport, () => 'a'.repeat(64));
const gateway = new ConnectorGateway({
  store,
  drivers: [readDriver],
  connection: (connectorId) => connectorId === 'gmail' ? connection : null,
  authenticate: (actor) => actor === operatorActor ? { kind: 'operator' } : actor === agentActor ? agent : null,
});

function completedResult(value: unknown, label: string) {
  assert.ok(value && typeof value === 'object' && (value as { status?: string }).status === 'completed', `${label} should complete`);
  return (value as { result: unknown }).result;
}

async function expectConnectorError(promise: Promise<unknown>, code: ConnectorError['code']) {
  await assert.rejects(promise, (error: unknown) => error instanceof ConnectorError && error.code === code);
}

try {
  store.setCapabilityEnabled('gmail', 'gmail.read', true);
  store.setCapabilityEnabled('gmail', 'gmail.labels', true);
  store.setGrant(agent.grantScope, 'gmail', 'gmail.read', { allowedLabelIds: ['Label_news'] });
  store.setGrant(agent.grantScope, 'gmail', 'gmail.labels', { allowedLabelIds: ['Label_news'] });

  for (const [operationId, input, capability] of [
    ['gmail.labels.list', {}, 'gmail.labels'],
    ['gmail.search', { limit: 5, labelIds: ['Label_news'] }, 'gmail.read'],
    ['gmail.message.get', { messageId: 'message_news' }, 'gmail.read'],
    ['gmail.thread.get', { threadId: 'thread_news' }, 'gmail.read'],
  ] as const) {
    store.setGrant(agent.grantScope, 'gmail', capability, {});
    const before = transport.calls.length;
    await expectConnectorError(gateway.invoke(agentActor, operationId, input), 'unsupported_constraint');
    assert.equal(transport.calls.length, before, `${operationId} must reject an empty agent grant before Gmail I/O`);
    store.setGrant(agent.grantScope, 'gmail', capability, { allowedLabelIds: ['Label_news'] });
  }

  const newsMetadata = providerMessage('message_news', 'thread_news', ['Label_news', 'INBOX'], { snippet: 'approved-snippet' });
  const privateMetadata = providerMessage('message_private', 'thread_news', ['Label_private'], { snippet: 'PRIVATE-SNIPPET-DO-NOT-RETURN' });
  const fullById: Record<string, unknown> = {
    message_news: providerMessage('message_news', 'thread_news', ['Label_news', 'INBOX']),
    message_private: providerMessage('message_private', 'thread_news', ['Label_private'], {
      snippet: 'PRIVATE-SNIPPET-DO-NOT-RETURN', plain: 'PRIVATE-BODY-DO-NOT-RETURN',
    }),
  };
  let listPages: Record<string, unknown> = {
    messages: [{ id: 'message_news', threadId: 'thread_news' }, { id: 'message_private', threadId: 'thread_news' }],
    nextPageToken: 'next_page_cursor',
  };
  let threadMessages: unknown[] = [newsMetadata, privateMetadata];

  transport.handler = (requestPath, params) => {
    if (requestPath === '/gmail/v1/users/me/labels') {
      return { status: 200, payload: { labels: [
        { id: 'INBOX', name: 'Inbox', type: 'system' },
        { id: 'Label_news', name: 'Newsletters', type: 'user' },
        { id: 'Label_private', name: 'Private', type: 'user' },
      ] } };
    }
    if (requestPath === '/gmail/v1/users/me/messages') {
      if (params.get('pageToken') === 'next_page_cursor') {
        return { status: 200, payload: { messages: [{ id: 'message_news', threadId: 'thread_news' }] } };
      }
      return { status: 200, payload: structuredClone(listPages) };
    }
    if (requestPath === '/gmail/v1/users/me/threads/thread_news') {
      return { status: 200, payload: { id: 'thread_news', messages: structuredClone(threadMessages) } };
    }
    const messageMatch = /^\/gmail\/v1\/users\/me\/messages\/([^/]+)$/.exec(requestPath);
    if (messageMatch) {
      const id = messageMatch[1];
      const full = params.get('format') === 'full';
      if (full) return { status: 200, payload: structuredClone(fullById[id]) };
      return { status: 200, payload: structuredClone(id === 'message_news' ? newsMetadata : privateMetadata) };
    }
    return { status: 404, payload: {} };
  };

  const labels = completedResult(await gateway.invoke(agentActor, 'gmail.labels.list', {}), 'agent labels') as {
    labels: Array<{ id: string; type: string }>;
  };
  assert.deepEqual(labels.labels.map((label) => label.id), ['Label_news'], 'agents only see user labels explicitly granted');

  const beforeDenied = transport.calls.length;
  await expectConnectorError(gateway.invoke(agentActor, 'gmail.search', { limit: 5, labelIds: ['Label_private'] }), 'unsupported_constraint');
  await expectConnectorError(gateway.invoke(agentActor, 'gmail.search', { limit: 5 }), 'unsupported_constraint');
  assert.equal(transport.calls.length, beforeDenied, 'search outside or without an approved label is rejected before provider access');

  const search = completedResult(await gateway.invoke(agentActor, 'gmail.search', {
    limit: 25, query: ' from:newsletter@example.com ', labelIds: ['Label_news'],
  }), 'agent search') as { messages: Array<Record<string, unknown>>; nextPageToken?: string };
  assert.equal(transport.calls.at(-3)?.path, '/gmail/v1/users/me/messages');
  assert.equal(transport.calls.at(-3)?.params.get('maxResults'), '10', 'agent search page size is clamped to its output contract');
  assert.equal(transport.calls.at(-3)?.params.get('q'), 'from:newsletter@example.com');
  assert.deepEqual(transport.calls.at(-3)?.params.getAll('labelIds'), ['Label_news']);
  assert.deepEqual(search.messages.map((message) => message.id), ['message_news'], 'each returned message must itself match the granted label');
  assert.deepEqual(search.messages[0].labelIds, ['Label_news'], 'ungranted labels are removed from agent output');
  assert.equal(search.messages[0].snippet, 'approved-snippet');
  assert.equal(search.nextPageToken, 'next_page_cursor');
  assert.equal(JSON.stringify(search).includes('PRIVATE-SNIPPET-DO-NOT-RETURN'), false);
  assert.equal(JSON.stringify(search).includes(token), false);

  const secondPage = completedResult(await gateway.invoke(agentActor, 'gmail.search', {
    limit: 5, labelIds: ['Label_news'], pageToken: 'next_page_cursor',
  }), 'agent next page') as { messages: Array<{ id: string }> };
  assert.equal(transport.calls.at(-2)?.params.get('pageToken'), 'next_page_cursor');
  assert.deepEqual(secondPage.messages.map((message) => message.id), ['message_news']);

  const threadStart = transport.calls.length;
  const thread = completedResult(await gateway.invoke(operatorActor, 'gmail.thread.get', {
    threadId: 'thread_news', labelIds: ['Label_news'], includeBody: true,
  }), 'operator thread') as { messages: Array<{ id: string; bodyText?: string; attachments?: Array<{ filename: string }> }> };
  assert.deepEqual(thread.messages.map((message) => message.id), ['message_news']);
  assert.equal(thread.messages[0].bodyText, 'plain-body-sentinel');
  assert.equal(Reflect.get(thread.messages[0], 'mailboxKey'), 'a'.repeat(64));
  assert.match(Reflect.get(thread.messages[0], 'readRevision'), /^[0-9a-f]{64}$/);
  assert.equal(Object.hasOwn(secondPage.messages[0], 'mailboxKey'), false);
  assert.equal(thread.messages[0].attachments?.[0]?.filename, 'private.txt', 'operator can see attachment metadata without reading file bytes');
  const threadCalls = transport.calls.slice(threadStart);
  assert.equal(threadCalls.some((call) => call.path.endsWith('/message_private') && call.params.get('format') === 'full'), false,
    'an unauthorized member of a matching thread is never fetched as full content');
  assert.equal(JSON.stringify(thread).includes('PRIVATE-SNIPPET-DO-NOT-RETURN'), false);
  assert.equal(JSON.stringify(thread).includes('PRIVATE-BODY-DO-NOT-RETURN'), false);
  assert.equal(JSON.stringify(thread).includes('html-body-sentinel'), true, 'operator detail receives bounded HTML for safe local rendering');
  assert.equal(JSON.stringify(thread).includes('attachment-sentinel'), false);

  const agentThread = completedResult(await gateway.invoke(agentActor, 'gmail.thread.get', {
    threadId: 'thread_news',
  }), 'agent thread') as { messages: Array<Record<string, unknown>> };
  assert.deepEqual(agentThread.messages.map((message) => message.id), ['message_news'],
    'agent thread projection re-applies the grant to every individual message');
  assert.deepEqual(agentThread.messages[0].labelIds, ['Label_news']);
  assert.equal(JSON.stringify(agentThread).includes('html-body-sentinel'), false, 'agent thread projection excludes operator HTML');
  assert.equal(JSON.stringify(agentThread).includes('private.txt'), false, 'agent thread projection excludes attachment metadata');
  assert.equal(JSON.stringify(agentThread).includes('PRIVATE-SNIPPET-DO-NOT-RETURN'), false,
    'a matching sibling message never authorizes an ungranted snippet');

  const unlabelled = providerMessage('message_unlabelled', 'thread_news', []);
  delete (unlabelled as { labelIds?: string[] }).labelIds;
  threadMessages = [unlabelled];
  const operatorUnlabelled = completedResult(await gateway.invoke(operatorActor, 'gmail.thread.get', {
    threadId: 'thread_news',
  }), 'operator unlabelled thread') as { messages: Array<{ labelIds: string[] }> };
  assert.deepEqual(operatorUnlabelled.messages[0].labelIds, []);
  const agentUnlabelled = completedResult(await gateway.invoke(agentActor, 'gmail.thread.get', {
    threadId: 'thread_news',
  }), 'agent unlabelled thread') as { messages: unknown[] };
  assert.deepEqual(agentUnlabelled.messages, [], 'missing provider labelIds never passes an agent label grant');
  threadMessages = [newsMetadata, privateMetadata];

  const agentMessage = completedResult(await gateway.invoke(agentActor, 'gmail.message.get', {
    messageId: 'message_news',
  }), 'agent message') as { message: Record<string, unknown> };
  assert.equal(agentMessage.message.id, 'message_news');
  assert.equal('bodyText' in agentMessage.message, false, 'agent projections never include message bodies');
  assert.equal('bodyHtml' in agentMessage.message, false, 'agent projections never include HTML bodies');
  assert.equal(JSON.stringify(agentMessage).includes(token), false);

  const message = completedResult(await gateway.invoke(operatorActor, 'gmail.message.get', {
    messageId: 'message_news', includeBody: true,
  }), 'operator message') as { message: Record<string, unknown> };
  assert.equal(message.message.bodyText, 'plain-body-sentinel');
  assert.equal(Reflect.get(message.message, 'readRevision'), Reflect.get(thread.messages[0], 'readRevision'));
  assert.equal(JSON.stringify(message).includes('html-body-sentinel'), true, 'operator detail can render HTML');
  assert.equal(JSON.stringify(message).includes('attachment-sentinel'), false);
  assert.equal(JSON.stringify(message).includes('raw-provider-field-sentinel'), false);
  assert.equal(JSON.stringify(message).includes(token), false, 'provider bearer credentials never enter connector output');

  const agentBodyCallsBefore = transport.calls.length;
  await expectConnectorError(gateway.invoke(agentActor, 'gmail.message.get', {
    messageId: 'message_news', includeBody: true,
  }), 'unsupported_constraint');
  assert.equal(transport.calls.length, agentBodyCallsBefore, 'agent body requests fail before provider access');

  fullById.message_news = providerMessage('message_news', 'thread_news', ['Label_private'], {
    snippet: 'CHANGED-PRIVATE-SNIPPET', plain: 'CHANGED-PRIVATE-BODY',
  });
  const changedLabels = completedResult(await gateway.invoke(operatorActor, 'gmail.message.get', {
    messageId: 'message_news', labelIds: ['Label_news'], includeBody: true,
  }), 'message whose labels changed during body read') as { message: unknown };
  assert.equal(changedLabels.message, null, 'full-message labels are rechecked before body decoding/output');
  assert.equal(JSON.stringify(changedLabels).includes('CHANGED-PRIVATE'), false);
  fullById.message_news = providerMessage('message_news', 'thread_news', ['Label_news']);

  const callsBeforeScopeFailure = transport.calls.length;
  connection = { ...connection, scopes: ['https://www.googleapis.com/auth/gmail.labels'] };
  await expectConnectorError(gateway.invoke(operatorActor, 'gmail.search', { limit: 1 }), 'scope_missing');
  assert.equal(transport.calls.length, callsBeforeScopeFailure, 'missing read scope is rejected before Gmail I/O');
  connection = { ...connection, scopes: ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.labels'] };

  const beforeReconnect = transport.calls.length;
  reconnectDuringResolve = true;
  await expectConnectorError(gateway.invoke(operatorActor, 'gmail.search', { limit: 1 }), 'connection_changed');
  assert.equal(transport.calls.length, beforeReconnect, 'a reconnect during async token resolution prevents the request');

  listPages = { messages: 'malformed-provider-list' };
  await expectConnectorError(gateway.invoke(operatorActor, 'gmail.search', { limit: 1 }), 'invalid_output');
  listPages = { messages: [{ id: 'message_news', threadId: 'thread_news' }] };

  const combinedDriver = new GmailConnectorDriver({
    async execute() { throw new Error('The write executor must not run in this composition test.'); },
  }, readDriver);
  assert.ok(combinedDriver.operations.some((operation) => operation.id === 'gmail.search'));
  assert.ok(combinedDriver.operations.some((operation) => operation.id === 'gmail.send'));
  assert.equal(combinedDriver.capabilities.filter((capability) => capability.connectorId === 'gmail').length, 4);

  transport.handler = () => ({ status: 429, payload: { error: 'quota' }, retryAfterMs: 30_000 });
  await expectConnectorError(gateway.invoke(operatorActor, 'gmail.labels.list', {}), 'rate_limited');
  assert.equal(recordedRetryAfterMs, 30_000, 'provider retry timing is forwarded to the existing read-cooldown owner');
  const beforeCooldown = transport.calls.length;
  const beforeCooldownAuth = authorizationResolutions;
  readBlocked = true;
  await expectConnectorError(gateway.invoke(operatorActor, 'gmail.labels.list', {}), 'rate_limited');
  assert.equal(transport.calls.length, beforeCooldown, 'an active read cooldown blocks provider I/O');
  assert.equal(authorizationResolutions, beforeCooldownAuth, 'cooldown also avoids token/profile resolution');
  readBlocked = false;

  let capturedUrl: URL | undefined;
  let capturedInit: RequestInit | undefined;
  let fetchCount = 0;
  const safeFetch = new FetchGmailReadTransport(async (input, init) => {
    fetchCount += 1;
    capturedUrl = new URL(String(input));
    capturedInit = init;
    return new Response('{"messages":[]}', { status: 200, headers: { 'content-type': 'application/json' } });
  }, { timeoutMs: 500, maxResponseBytes: 128 });
  await safeFetch.get('/gmail/v1/users/me/messages', new URLSearchParams({ q: 'from:a@example.com' }), token);
  assert.equal(capturedUrl?.origin, 'https://gmail.googleapis.com');
  assert.equal(capturedUrl?.searchParams.get('q'), 'from:a@example.com');
  assert.equal(capturedInit?.method, 'GET');
  assert.equal(capturedInit?.redirect, 'error');
  assert.equal(capturedInit?.cache, 'no-store');
  assert.equal(new Headers(capturedInit?.headers).get('authorization'), `Bearer ${token}`);
  await assert.rejects(safeFetch.get('https://attacker.example/steal', new URLSearchParams(), token),
    (error: unknown) => error instanceof GmailReadTransportError && error.failure === 'network');
  assert.equal(fetchCount, 1, 'non-Gmail paths are rejected before invoking fetch');

  const largeFetch = new FetchGmailReadTransport(async () => new Response('{"large":"' + 'x'.repeat(100) + '"}', { status: 200 }), {
    timeoutMs: 500, maxResponseBytes: 32,
  });
  await assert.rejects(largeFetch.get('/gmail/v1/users/me/messages', new URLSearchParams(), token),
    (error: unknown) => error instanceof GmailReadTransportError && error.failure === 'response_too_large');

  const malformedJsonFetch = new FetchGmailReadTransport(async () => new Response('{not-json', { status: 200 }), { timeoutMs: 500 });
  await assert.rejects(malformedJsonFetch.get('/gmail/v1/users/me/messages', new URLSearchParams(), token),
    (error: unknown) => error instanceof GmailReadTransportError && error.failure === 'invalid_json');

  const timeoutFetch = new FetchGmailReadTransport((_input, init) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  }), { timeoutMs: 5 });
  await assert.rejects(timeoutFetch.get('/gmail/v1/users/me/messages', new URLSearchParams(), token),
    (error: unknown) => error instanceof GmailReadTransportError && error.failure === 'timeout');

  console.log('gmailReadDriver: label isolation, bounded Gmail reads, projection, pagination, reconnect, MIME privacy, and transport checks passed');
} finally {
  store.close();
  fs.rmSync(tempDirectory, { recursive: true, force: true });
}
