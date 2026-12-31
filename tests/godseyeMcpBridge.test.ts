import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

const bridge = await import('../scripts/godseye-mcp.ts');
const { BridgeError, ConnectorGatewayClient, createBridgeServer, loadBridgeConfiguration, validateConnectorOrigin } = bridge;

const AGENT_KEY = `gek_v1.${'a'.repeat(32)}.${'B'.repeat(43)}`;
const ORIGIN = 'https://connector.fixture.test';
const APPROVAL_ID = 'approval_00000000-0000-4000-8000-000000000001';
const OPERATION_ID = 'gmail.list_messages';

type FetchCall = { url: URL; init?: RequestInit };
type MockFetchHandler = (url: URL, init?: RequestInit) => Response | Promise<Response>;

function mockFetch(handler: MockFetchHandler) {
  const calls: FetchCall[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url);
    calls.push({ url, init });
    return handler(url, init);
  };
  return { calls, fetcher };
}

function gateway(fetcher: typeof fetch, timeoutMs = 1_000) {
  return new ConnectorGatewayClient({ origin: ORIGIN, agentKey: AGENT_KEY, timeoutMs }, fetcher);
}

function jsonResponse(value: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function hasCode(code: string) {
  return (error: unknown) => error instanceof BridgeError && error.code === code;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => { resolve = yes; });
  return { promise, resolve };
}

test('accepts only safe connector origins and an exact agent-key format', () => {
  assert.equal(validateConnectorOrigin('https://CONNECTOR.example:443').origin, 'https://connector.example');
  assert.equal(validateConnectorOrigin('http://127.0.0.1:3000').origin, 'http://127.0.0.1:3000');
  assert.equal(validateConnectorOrigin('http://localhost:3000').origin, 'http://localhost:3000');

  for (const origin of [
    'http://connector.example',
    'https://connector.example/path',
    'https://user:pass@connector.example',
    'https://connector.example?next=https://elsewhere.example',
    'ftp://connector.example',
    'https://connector.example ',
  ]) {
    assert.throws(() => validateConnectorOrigin(origin), hasCode('invalid_configuration'), origin);
  }

  const valid = loadBridgeConfiguration({ GODS_EYE_CONNECTOR_ORIGIN: ORIGIN, GODS_EYE_AGENT_KEY: AGENT_KEY });
  assert.deepEqual(valid, { origin: ORIGIN, agentKey: AGENT_KEY, timeoutMs: 15_000 });
  for (const agentKey of [` ${AGENT_KEY}`, `${AGENT_KEY} `, 'gek_v1.not-a-key']) {
    assert.throws(
      () => loadBridgeConfiguration({ GODS_EYE_CONNECTOR_ORIGIN: ORIGIN, GODS_EYE_AGENT_KEY: agentKey }),
      (error: unknown) => hasCode('invalid_configuration')(error)
        && !(error instanceof Error && error.message.includes(agentKey)),
    );
  }
});

test('bounds serialized request and response bodies before returning connector data', async () => {
  const requestMock = mockFetch(() => jsonResponse({ status: 'completed', operationId: OPERATION_ID, result: {} }));
  await assert.rejects(
    gateway(requestMock.fetcher).invoke(OPERATION_ID, { filter: 'x'.repeat(64 * 1024) }, 'bounded-request'),
    hasCode('bounds_exceeded'),
  );
  assert.equal(requestMock.calls.length, 0, 'oversized input must be rejected before fetch');

  const responseMock = mockFetch(() => jsonResponse({
    status: 'completed', operationId: OPERATION_ID, result: { payload: 'x'.repeat(520 * 1024) },
  }));
  await assert.rejects(
    gateway(responseMock.fetcher).invoke(OPERATION_ID, {}, 'bounded-response'),
    hasCode('bounds_exceeded'),
  );
  assert.equal(responseMock.calls.length, 1);
});

test('rejects provider credentials as invoke input fields', async () => {
  const mock = mockFetch(() => jsonResponse({ status: 'completed', operationId: OPERATION_ID, result: {} }));
  const client = gateway(mock.fetcher);

  for (const field of ['accessToken', 'refreshToken', 'clientSecret']) {
    await assert.rejects(
      client.invoke(OPERATION_ID, { [field]: `synthetic-${field}-value` }, `credential-${field}`),
      hasCode('unsafe_input'),
      `${field} must never be accepted from the MCP caller`,
    );
  }
  assert.equal(mock.calls.length, 0);
});

test('uses manual redirects and rejects every 3xx gateway response', async () => {
  const mock = mockFetch(() => new Response('synthetic redirect body', {
    status: 307,
    headers: { location: 'https://redirect-target.invalid/collect' },
  }));

  await assert.rejects(gateway(mock.fetcher).invoke(OPERATION_ID, {}, 'redirect-test'), hasCode('redirect_rejected'));
  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].url.href, `${ORIGIN}/api/connectors/invoke`);
  assert.equal(mock.calls[0].init?.redirect, 'manual');
});

test('keeps approval pending and replay results distinct from completed provider actions', async () => {
  const mock = mockFetch((url, init) => {
    if (init?.method === 'GET') {
      return jsonResponse({ approvalId: APPROVAL_ID, status: 'pending', edited: false });
    }
    const request = JSON.parse(String(init?.body)) as { requestKey: string };
    if (mock.calls.filter((call) => call.init?.method === 'POST').length === 1) {
      return jsonResponse({ status: 'pending_approval', operationId: OPERATION_ID, approvalId: APPROVAL_ID });
    }
    return jsonResponse({
      status: 'approval_replay', operationId: OPERATION_ID, approvalId: APPROVAL_ID,
      approvalStatus: 'approved', replayedRequestKey: request.requestKey,
    });
  });
  const client = gateway(mock.fetcher);

  const pending = await client.invoke(OPERATION_ID, {}, 'stable-approval-key');
  assert.equal(pending.status, 'pending_approval');
  assert.equal(pending.approvalId, APPROVAL_ID);
  assert.match(String(pending.message), /not a completed or sent action/i);

  const replay = await client.invoke(OPERATION_ID, {}, 'stable-approval-key');
  assert.equal(replay.status, 'approval_replay');
  assert.equal(replay.approvalStatus, 'approved');
  assert.equal(replay.approvalId, APPROVAL_ID);
  assert.match(String(replay.message), /reused an existing approval/i);
  assert.match(String(replay.message), /does not itself claim a new provider action/i);
  assert.equal(mock.calls[0].init?.body, mock.calls[1].init?.body, 'a replay must use the unchanged request key and input');

  const status = await client.approvalStatus(APPROVAL_ID);
  assert.equal(status.status, 'pending');
  assert.match(String(status.message), /no provider completion is claimed/i);
  assert.equal(mock.calls[2].init?.method, 'GET');
  assert.equal(mock.calls[2].url.pathname, `/api/connectors/approvals/${APPROVAL_ID}/status`);
});

test('distinguishes timeout from caller cancellation and stops the mock transport', async () => {
  const timeoutMock = mockFetch((_url, init) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
  }));
  await assert.rejects(
    gateway(timeoutMock.fetcher, 100).invoke(OPERATION_ID, {}, 'retry-after-timeout'),
    hasCode('timeout'),
  );
  assert.equal(timeoutMock.calls.length, 1);

  const started = deferred<void>();
  const cancellationMock = mockFetch((_url, init) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
    started.resolve();
  }));
  const controller = new AbortController();
  const request = gateway(cancellationMock.fetcher).invoke(OPERATION_ID, {}, 'retry-after-cancel', controller.signal);
  await started.promise;
  controller.abort();
  await assert.rejects(request, hasCode('cancelled'));
  assert.equal(cancellationMock.calls.length, 1);

  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(
    gateway(cancellationMock.fetcher).invoke(OPERATION_ID, {}, 'already-cancelled', preAborted.signal),
    hasCode('cancelled'),
  );
  assert.equal(cancellationMock.calls.length, 1, 'pre-cancelled work must not reach fetch');
});

test('preserves pagination cursors while keeping provider secrets out of MCP tool output', async () => {
  const cursorIn = { paginationToken: 'synthetic-pagination-cursor-in', nextPageToken: 'synthetic-next-page-cursor-in' };
  const cursorOut = { paginationToken: 'synthetic-pagination-cursor-out', nextPageToken: 'synthetic-next-page-cursor-out' };
  const providerSecrets = [
    'synthetic-access-token-value',
    'synthetic-refresh-token-value',
    'synthetic-client-secret-value',
    'synthetic-provider-bearer-value-123456789',
  ];
  const mock = mockFetch((_url, init) => {
    const request = JSON.parse(String(init?.body)) as { input: Record<string, unknown> };
    assert.deepEqual(request.input, cursorIn, 'opaque cursors must cross the bridge unchanged');
    return jsonResponse({
      status: 'completed',
      operationId: OPERATION_ID,
      result: {
        ...cursorOut,
        accessToken: providerSecrets[0],
        refreshToken: providerSecrets[1],
        clientSecret: providerSecrets[2],
        diagnostic: `Upstream authorization: Bearer ${providerSecrets[3]}`,
        echoedKey: `synthetic diagnostic ${AGENT_KEY}`,
      },
    });
  });

  const server = createBridgeServer(gateway(mock.fetcher));
  const client = new Client({ name: 'bridge-test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const toolList = await client.listTools();
    assert.deepEqual(
      toolList.tools.map(({ name }) => name).sort(),
      [
        'gmail_draft', 'gmail_get_message', 'gmail_get_thread', 'gmail_list_labels', 'gmail_search', 'gmail_send',
        'get_connector_approval_status', 'invoke_connector',
        'godseye_alert_decide', 'godseye_alert_matches', 'godseye_alert_propose', 'godseye_citation_check', 'godseye_memory_record', 'godseye_memory_search',
        'godseye_map_picture_request', 'godseye_map_picture_requests', 'godseye_market_candles', 'godseye_message_places', 'godseye_message_send', 'godseye_report_draft',
        'x_following', 'x_get_post', 'x_mentions', 'x_search', 'x_timeline',
      ].sort(),
      'the MCP surface should expose named Gmail, X and God’s Eye aliases plus generic invoke and approval status',
    );
    const toolResult = await client.callTool({
      name: 'invoke_connector',
      arguments: { operationId: OPERATION_ID, input: cursorIn, requestKey: 'cursor-round-trip' },
    });

    assert.ok(Array.isArray(toolResult.content));
    const textBlock = toolResult.content.find((block) => block.type === 'text');
    assert.ok(textBlock && textBlock.type === 'text');
    const output = JSON.parse(textBlock.text) as { result: Record<string, unknown> };
    assert.deepEqual(
      { paginationToken: output.result.paginationToken, nextPageToken: output.result.nextPageToken },
      cursorOut,
      'opaque response cursors must remain available to the agent',
    );
    assert.equal(output.result.accessToken, '[REDACTED]');
    assert.equal(output.result.refreshToken, '[REDACTED]');
    assert.equal(output.result.clientSecret, '[REDACTED]');
    assert.equal(output.result.diagnostic, 'Upstream authorization: Bearer [REDACTED]');
    assert.equal(output.result.echoedKey, 'synthetic diagnostic [REDACTED]');

    const serializedToolResult = JSON.stringify(toolResult);
    for (const secret of [...providerSecrets, AGENT_KEY]) {
      assert.equal(serializedToolResult.includes(secret), false, `tool output leaked ${secret}`);
    }
    assert.equal(mock.calls.length, 1);
    assert.equal(mock.calls[0].init?.headers && new Headers(mock.calls[0].init.headers).get('authorization'), `Bearer ${AGENT_KEY}`);
    assert.equal(mock.calls[0].url.origin, ORIGIN, 'the only outbound request must target the configured fixture origin');
  } finally {
    await Promise.allSettled([client.close(), server.close()]);
  }
});

test('named Gmail tool dispatches through the same scoped gateway operation', async () => {
  const mock = mockFetch((_url, init) => {
    const request = JSON.parse(String(init?.body)) as { operationId: string; input: Record<string, unknown>; requestKey: string };
    assert.equal(request.operationId, 'gmail.search');
    assert.deepEqual(request.input, { limit: 5, pageToken: 'next-page' });
    assert.equal(request.requestKey, 'gmail-page-2');
    return jsonResponse({ status: 'completed', operationId: 'gmail.search', result: { messages: [], nextPageToken: 'page-3' } });
  });
  const server = createBridgeServer(gateway(mock.fetcher));
  const client = new Client({ name: 'bridge-named-tool-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const result = await client.callTool({
      name: 'gmail_search',
      arguments: { input: { limit: 5, pageToken: 'next-page' }, requestKey: 'gmail-page-2' },
    });
    assert.equal(result.isError, undefined);
    assert.equal(mock.calls.length, 1);
    assert.ok(Array.isArray(result.content));
    const block = result.content.find((item) => item.type === 'text');
    assert.ok(block && block.type === 'text');
    assert.equal((JSON.parse(block.text) as { result: { nextPageToken: string } }).result.nextPageToken, 'page-3');
  } finally {
    await client.close();
    await server.close();
  }
});
