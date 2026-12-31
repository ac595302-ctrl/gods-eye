import assert from 'node:assert/strict';
import {
  ConnectorApprovalClientError,
  createConnectorApprovalClient,
} from '../src/features/external-apps/runtime/connectorApprovalClient';

const digest = 'a'.repeat(64);
const approvalId = 'approval_12345678-1234-1234-1234-123456789abc';
const fixtureApproval = {
  id: approvalId,
  operationId: 'gmail.send',
  summary: 'Send Gmail message',
  status: 'pending',
  preview: {
    connectorId: 'gmail',
    providerAccount: 'fixture-account',
    action: { kind: 'send', recipients: { to: ['fixture@example.test'], cc: [], bcc: [] }, subject: 'Fixture', text: 'Test body', html: '<p>Test body</p>', attachments: [] },
  },
  previewDigest: digest,
  expiresAt: '2026-09-23T20:00:00.000Z',
  edited: false,
  payloadPurged: false,
};

function jsonResponse(body: unknown, status = 200, headers?: HeadersInit) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...Object.fromEntries(new Headers(headers).entries()) } });
}

type RecordedRequest = { url: string; init?: RequestInit };

function fakeFetch(responses: Response[]) {
  const calls: RecordedRequest[] = [];
  const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    const next = responses.shift();
    if (!next) throw new Error('Unexpected fake fetch request.');
    return next;
  };
  return { calls, fetcher };
}

{
  const { calls, fetcher } = fakeFetch([
    jsonResponse({
      items: [{ id: approvalId, connectorId: 'gmail', operationId: 'gmail.send', summary: 'Send Gmail message', createdAt: '2026-09-23T19:00:00.000Z', expiresAt: '2026-09-23T19:30:00.000Z', edited: false }],
      nextCursor: approvalId,
      total: 3,
    }),
    jsonResponse(fixtureApproval),
  ]);
  const client = createConnectorApprovalClient(fetcher);
  const page = await client.listPending({ limit: 1, afterId: 'cursor with spaces' });
  assert.equal(page.total, 3);
  assert.equal(page.items[0]?.id, approvalId);
  assert.equal(calls[0]?.url, '/api/connectors/approvals?limit=1&afterId=cursor+with+spaces');
  assert.equal(calls[0]?.init?.method, 'GET');
  assert.equal(calls[0]?.init?.credentials, 'same-origin');
  assert.equal(calls[0]?.init?.cache, 'no-store');

  const detail = await client.getApproval(approvalId);
  assert.equal(detail.previewDigest, digest);
  assert.deepEqual(detail.preview, fixtureApproval.preview);
  assert.equal(calls[1]?.url, `/api/connectors/approvals/${encodeURIComponent(approvalId)}`);
}

{
  const editedPreview = { ...fixtureApproval.preview, action: { ...fixtureApproval.preview.action, subject: 'Edited fixture' } };
  const { calls, fetcher } = fakeFetch([
    jsonResponse({ status: 'approved', approvalId, edited: false }),
    jsonResponse({ status: 'pending_approval', approvalId, preview: editedPreview, previewDigest: 'b'.repeat(64), edited: true }, 202),
    jsonResponse({ status: 'denied', approvalId }),
  ]);
  const client = createConnectorApprovalClient(fetcher);

  await assert.rejects(client.decide(approvalId, { decision: 'approve', previewDigest: 'not-a-digest' }), TypeError);
  assert.equal(calls.length, 0, 'invalid approval confirmation must not issue a request');

  const approved = await client.decide(approvalId, { decision: 'approve', previewDigest: digest });
  assert.equal(approved.status, 'approved');
  assert.equal(calls[0]?.url, `/api/connectors/approvals/${encodeURIComponent(approvalId)}/decide`);
  assert.equal(calls[0]?.init?.method, 'POST');
  assert.equal(calls[0]?.init?.credentials, 'same-origin');
  assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), { decision: 'approve', previewDigest: digest });

  const edited = await client.decide(approvalId, {
    decision: 'approve',
    previewDigest: digest,
    editedInput: { kind: 'send', to: ['changed@example.test'], text: 'Edited fixture' },
  });
  assert.equal(edited.status, 'pending_approval');
  if (edited.status !== 'pending_approval') throw new Error('Expected an edited proposal awaiting reconfirmation.');
  assert.equal(edited.previewDigest, 'b'.repeat(64));
  assert.deepEqual(JSON.parse(String(calls[1]?.init?.body)), {
    decision: 'approve',
    previewDigest: digest,
    editedInput: { kind: 'send', to: ['changed@example.test'], text: 'Edited fixture' },
  });

  const denied = await client.decide(approvalId, { decision: 'deny' });
  assert.equal(denied.status, 'denied');
  assert.deepEqual(JSON.parse(String(calls[2]?.init?.body)), { decision: 'deny' });
}

{
  const attachmentBytes = Buffer.from('verified attachment fixture');
  const filename = 'review 📎.txt';
  const sha256 = (await import('node:crypto')).createHash('sha256').update(attachmentBytes).digest('hex');
  const encodedFilename = Buffer.from(filename, 'utf8').toString('base64url');
  const metadata = { filename, contentType: 'text/plain', sizeBytes: attachmentBytes.length, sha256 };
  const { calls, fetcher } = fakeFetch([new Response(attachmentBytes, { status: 200, headers: {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="review.txt"; filename*=UTF-8''review%20%F0%9F%93%8E.txt`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Connector-Attachment-Filename': encodedFilename,
    'X-Connector-Attachment-Size': String(attachmentBytes.length),
    'X-Connector-Attachment-SHA256': sha256,
  } })]);
  const blob = await createConnectorApprovalClient(fetcher).getAttachment(approvalId, 0, metadata);
  assert.equal(Buffer.from(await blob.arrayBuffer()).toString(), attachmentBytes.toString());
  assert.equal(calls[0]?.url, `/api/connectors/approvals/${encodeURIComponent(approvalId)}/attachments/0`);
  assert.equal(calls[0]?.init?.method, 'GET');
  assert.equal(calls[0]?.init?.credentials, 'same-origin');
  assert.equal(calls[0]?.init?.cache, 'no-store');
  assert.equal(new Headers(calls[0]?.init?.headers).get('Accept'), 'application/octet-stream');
}

{
  const attachmentBytes = Buffer.from('tampered');
  const expectedBytes = Buffer.from('verified');
  const filename = 'tampered.bin';
  const sha256 = (await import('node:crypto')).createHash('sha256').update(expectedBytes).digest('hex');
  const response = new Response(attachmentBytes, { status: 200, headers: {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': 'attachment; filename="tampered.bin"',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Connector-Attachment-Filename': Buffer.from(filename, 'utf8').toString('base64url'),
    'X-Connector-Attachment-Size': String(expectedBytes.length),
    'X-Connector-Attachment-SHA256': sha256,
  } });
  await assert.rejects(createConnectorApprovalClient(async () => response).getAttachment(approvalId, 0, {
    filename, contentType: 'application/octet-stream', sizeBytes: expectedBytes.length, sha256,
  }), (error: unknown) => error instanceof ConnectorApprovalClientError && error.code === 'integrity_mismatch');
}

{
  const { calls, fetcher } = fakeFetch([jsonResponse({ status: 'approved', approvalId, edited: false })]);
  const client = createConnectorApprovalClient(fetcher);
  await assert.rejects(client.decide(approvalId, {
    decision: 'approve', previewDigest: digest, reviewedAttachments: [{ index: 0, sha256: 'bad' }],
  }), TypeError);
  assert.equal(calls.length, 0, 'invalid per-attachment proof does not reach the server');
  await client.decide(approvalId, {
    decision: 'approve', previewDigest: digest, reviewedAttachments: [{ index: 0, sha256: digest }],
  });
  assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), {
    decision: 'approve', previewDigest: digest, reviewedAttachments: [{ index: 0, sha256: digest }],
  });
}

{
  const controller = new AbortController();
  const { calls, fetcher } = fakeFetch([jsonResponse({ items: [], nextCursor: null, total: 0 })]);
  await createConnectorApprovalClient(fetcher).listPending({ signal: controller.signal });
  assert.equal(calls[0]?.init?.signal, controller.signal, 'caller cancellation must reach fetch');
}

{
  const { fetcher } = fakeFetch([jsonResponse({ error: 'Approval changed.', code: 'approval_stale' }, 409, { 'Retry-After': '2' })]);
  await assert.rejects(createConnectorApprovalClient(fetcher).getApproval(approvalId), (error: unknown) => {
    assert.ok(error instanceof ConnectorApprovalClientError);
    assert.equal(error.status, 409);
    assert.equal(error.code, 'approval_stale');
    assert.equal(error.retryAfter, '2');
    assert.match(error.message, /Approval changed/);
    return true;
  });
}

{
  const { fetcher } = fakeFetch([jsonResponse({ items: [{ id: approvalId }], nextCursor: null, total: 1 })]);
  await assert.rejects(createConnectorApprovalClient(fetcher).listPending(), (error: unknown) => {
    assert.ok(error instanceof ConnectorApprovalClientError);
    assert.equal(error.code, 'invalid_response');
    return true;
  });
}

console.log('Connector approval client fake-fetch tests passed.');
