import assert from 'node:assert/strict';
import {
  createExternalAppsClient,
  ExternalAppsClientError,
} from '../src/features/external-apps/ui/client';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

type Call = { url: string; init?: RequestInit };

function fakeFetch(responses: Response[]) {
  const calls: Call[] = [];
  const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    const response = responses.shift();
    if (!response) throw new Error('Unexpected fake fetch request.');
    return response;
  };
  return { calls, fetcher };
}

{
  const { calls, fetcher } = fakeFetch([
    jsonResponse({ readEnabled: false, labelsEnabled: false }),
    jsonResponse({ readEnabled: true, labelsEnabled: true }),
    jsonResponse({ status: 'completed', operationId: 'gmail.labels.list', result: { labels: [{ id: 'INBOX', name: 'Inbox', type: 'system' }] } }),
    jsonResponse({ status: 'completed', operationId: 'gmail.search', result: { messages: [], nextPageToken: 'next' } }),
    jsonResponse({ status: 'completed', operationId: 'gmail.message.get', result: { message: null } }),
    jsonResponse({ status: 'completed', operationId: 'gmail.thread.get', result: { threadId: 'thread-fixture', messages: [], truncated: false } }),
    jsonResponse({ status: 'completed', operationId: 'x.timeline', result: { posts: [], pagination: {}, warnings: [] } }),
    jsonResponse({ status: 'completed', operationId: 'x.mentions', result: { posts: [], pagination: {}, warnings: [] } }),
    jsonResponse({ status: 'completed', operationId: 'x.search', result: { posts: [], pagination: {}, warnings: [] } }),
    jsonResponse({ previewToken: 'a'.repeat(60), preview: { schemaVersion: 1, connectorId: 'gmail', remoteId: 'message-fixture', accountId: 'owner@example.test',
      selectedText: 'private selected text', previewDigest: 'a'.repeat(64), policy: { readerIntelProjection: 'disabled', automaticReaderIntelProjection: false,
        materializeCanonical: false, automaticNeuralMapPromotion: false } } }),
    jsonResponse({ state: 'created', sourceId: 'evidence-fixture', automaticReaderIntelProjection: false,
      canonicalObjectsCreated: 0, canonicalRelationsCreated: 0 }),
  ]);
  const client = createExternalAppsClient(fetcher);

  assert.deepEqual(await client.gmailReadSettings(), { readEnabled: false, labelsEnabled: false });
  assert.deepEqual(await client.setGmailReadEnabled(true), { readEnabled: true, labelsEnabled: true });
  assert.deepEqual(await client.gmailLabels(), [{ id: 'INBOX', name: 'Inbox', type: 'system' }]);
  assert.equal((await client.gmailSearch({ limit: 25, query: 'from:fixture', labelIds: ['INBOX'] })).nextPageToken, 'next');
  assert.equal((await client.gmailMessage('message-fixture')).message, null);
  assert.equal((await client.gmailThread('thread-fixture')).threadId, 'thread-fixture');
  await client.xTimeline({ limit: 10 });
  await client.xMentions({ limit: 10 });
  await client.xSearch({ query: 'fixture query' });
  const evidencePreview = await client.previewGmailEvidence('message-fixture');
  assert.equal(evidencePreview.preview.previewDigest, 'a'.repeat(64));
  const evidenceReceipt = await client.saveGmailEvidence(evidencePreview.previewToken, evidencePreview.preview.previewDigest);
  assert.equal(evidenceReceipt.sourceId, 'evidence-fixture');

  assert.equal(calls[0]?.url, '/api/connectors/settings/gmail/read');
  assert.equal(calls[0]?.init?.method, undefined);
  assert.equal(calls[1]?.init?.method, 'PATCH');
  assert.deepEqual(JSON.parse(String(calls[1]?.init?.body)), { enabled: true });
  for (const call of calls) {
    assert.equal(call.init?.credentials, 'same-origin');
    assert.equal(call.init?.cache, 'no-store');
  }
  const invocations = calls.filter((call) => call.url === '/api/connectors/invoke')
    .map((call) => JSON.parse(String(call.init?.body)) as { operationId: string; input: unknown });
  assert.deepEqual(invocations.map(({ operationId }) => operationId), [
    'gmail.labels.list', 'gmail.search', 'gmail.message.get', 'gmail.thread.get', 'x.timeline', 'x.mentions', 'x.search',
  ]);
  assert.deepEqual(invocations[1]?.input, { limit: 25, query: 'from:fixture', labelIds: ['INBOX'] });
  assert.deepEqual(invocations[6]?.input, { query: 'fixture query' });
  assert.equal(calls[9]?.url, '/api/connectors/evidence/gmail/preview');
  assert.deepEqual(JSON.parse(String(calls[9]?.init?.body)), { messageId: 'message-fixture', retention: '30_days' });
  assert.equal(calls[10]?.url, '/api/connectors/evidence/gmail/save');
  assert.deepEqual(JSON.parse(String(calls[10]?.init?.body)), {
    previewToken: 'a'.repeat(60), previewDigest: 'a'.repeat(64), confirmed: true,
  });
  assert.equal(calls[10]?.init?.credentials, 'same-origin');
  assert.equal(calls[10]?.init?.cache, 'no-store');
}

{
  const { calls, fetcher } = fakeFetch([
    jsonResponse({ readEnabled: false, followingEnabled: false }),
    jsonResponse({ readEnabled: true, followingEnabled: true }),
  ]);
  const client = createExternalAppsClient(fetcher);
  assert.deepEqual(await client.xReadSettings(), { readEnabled: false, followingEnabled: false });
  assert.deepEqual(await client.setXReadsEnabled(true), { readEnabled: true, followingEnabled: true });
  assert.equal(calls[0]?.url, '/api/connectors/settings/x/read');
  assert.equal(calls[1]?.init?.method, 'PATCH');
  assert.deepEqual(JSON.parse(String(calls[1]?.init?.body)), { enabled: true });
}

{
  const { fetcher } = fakeFetch([jsonResponse({ readEnabled: true, followingEnabled: 'yes' })]);
  await assert.rejects(createExternalAppsClient(fetcher).xReadSettings(), (error: unknown) =>
    error instanceof ExternalAppsClientError && error.code === 'invalid_response');
}

{
  const { fetcher } = fakeFetch([jsonResponse({ code: 'provider_error', error: 'X API tier does not include this endpoint.' }, 403)]);
  await assert.rejects(createExternalAppsClient(fetcher).xTimeline({ limit: 10 }), (error: unknown) =>
    error instanceof ExternalAppsClientError && error.code === 'tier_denied' && /API tier/.test(error.message));
}

{
  const { fetcher } = fakeFetch([jsonResponse({ code: 'invalid_input', error: 'Unknown connector operation: x.timeline' }, 400)]);
  await assert.rejects(createExternalAppsClient(fetcher).xTimeline({ limit: 10 }), (error: unknown) =>
    error instanceof ExternalAppsClientError && error.code === 'operation_unavailable' && /cannot read this part/.test(error.message));
}

{
  const { fetcher } = fakeFetch([jsonResponse({ status: 'completed', operationId: 'gmail.search', result: { messages: [{ id: 'missing-contract-fields' }] } })]);
  await assert.rejects(createExternalAppsClient(fetcher).gmailSearch({ limit: 25 }), (error: unknown) =>
    error instanceof ExternalAppsClientError && error.code === 'invalid_response');
}

{
  const revision = 'd'.repeat(64);
  const { calls, fetcher } = fakeFetch([
    jsonResponse({ readEnabled: true, followingEnabled: true, readRevision: revision }),
    jsonResponse({ status: 'completed', operationId: 'x.search', result: { posts: [], pagination: {}, warnings: [] } }),
    jsonResponse({ readEnabled: true, followingEnabled: true, readRevision: 'invalid' }),
  ]);
  const client=createExternalAppsClient(fetcher);
  const settings=await client.xReadSettings(undefined,{includeRevision:true});
  assert.equal(settings.readRevision,revision);
  await client.xSearch({query:'synthetic'},undefined,settings.readRevision);
  assert.equal(new Headers(calls[1].init?.headers).get('X-GE-X-Read-Revision'),revision);
  assert.deepEqual(JSON.parse(String(calls[1].init?.body)),{operationId:'x.search',input:{query:'synthetic'}});
  await assert.rejects(client.xReadSettings(undefined,{includeRevision:true}), (error: unknown) =>
    error instanceof ExternalAppsClientError && error.code === 'invalid_response');
}

console.log('External Apps client uses typed gateway operations and reports tier/malformed responses honestly.');
