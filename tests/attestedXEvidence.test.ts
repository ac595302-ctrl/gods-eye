import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createAttestedXEvidence, type XPostSnapshot } from '../src/features/external-apps/server/connectors/attestedXEvidence';
import type { ConnectorEvidenceItem, ConnectorEvidenceService } from '../src/features/external-apps/server/connectors/connectorEvidenceService';

const post: XPostSnapshot = {
  id: '123456789', text: 'A source-backed public post about maritime trade. #shipping',
  textTruncated: false, url: 'https://x.com/example/status/123456789',
  author: { username: 'example', name: 'Example' }, createdAt: '2026-09-26T12:00:00.000Z', links: [],
};
let now = Date.parse('2026-09-26T12:01:00.000Z');
let connection = { accountId: 'x-account-1', generation: 'generation-1' };
let returnedPost: XPostSnapshot | null = post;
let readCalls = 0;
let saveCalls = 0;
let savedItem: ConnectorEvidenceItem | null = null;
const saved = new Set<string>();
const evidence = {
  preview({ item }: { item: ConnectorEvidenceItem }) {
    const previewDigest = createHash('sha256').update(JSON.stringify(item)).digest('hex');
    return {
      schemaVersion: 1 as const, connectorId: 'x' as const, accountId: item.accountId,
      remoteId: item.remoteId, contentRevision: previewDigest, sourceRevisionNumber: item.sourceRevisionNumber,
      observedAt: item.observedAt, title: item.title, selectedText: item.text, attachments: [],
      policy: { materializeCanonical: false, automaticNeuralMapPromotion: false }, previewDigest,
    };
  },
  save({ item, previewDigest }: { item: ConnectorEvidenceItem; previewDigest: string }) {
    assert.equal(previewDigest, createHash('sha256').update(JSON.stringify(item)).digest('hex'));
    saveCalls += 1;
    savedItem = item;
    const state = saved.has(previewDigest) ? 'reused' : 'created';
    saved.add(previewDigest);
    return { state, sourceId: 'source-x-1', contentRevision: previewDigest, sourceRevisionNumber: 1,
      generation: 0, automaticReaderIntelProjection: false, canonicalObjectsCreated: 0, canonicalRelationsCreated: 0 };
  },
  revokeItem() { throw new Error('not used'); },
} as unknown as ConnectorEvidenceService;

const create = () => createAttestedXEvidence({
  key: 'stable-local-test-key-with-at-least-32-bytes', evidence, now: () => now,
  connection: () => connection,
  readPost: async (_actor, postId, signal) => {
    readCalls += 1;
    assert.equal(postId, post.id);
    assert.notEqual(signal?.aborted, true);
    return returnedPost;
  },
});

async function main() {
  const actor = {};
  const service = create();
  const { preview, previewToken } = await service.preview(actor, post.id, '30_days');
  assert.equal(readCalls, 1);
  assert.equal(preview.selectedText, post.text);
  assert.equal(preview.accountId, connection.accountId);
  assert.equal(preview.policy.materializeCanonical, false);
  assert.ok(!previewToken.includes(post.text), 'the token must encrypt provider text');
  assert.equal(service.save(actor, previewToken, preview.previewDigest).state, 'created');
  assert.equal(create().save(actor, previewToken, preview.previewDigest).state, 'reused', 'a stable key survives service restart');
  assert.equal(saveCalls, 2);
  assert.equal((savedItem as ConnectorEvidenceItem | null)?.sourceUrl, post.url);
  assert.equal((savedItem as ConnectorEvidenceItem | null)?.connectionGeneration, connection.generation);

  assert.throws(() => service.save(actor, `${previewToken.slice(0, -2)}AA`, preview.previewDigest), /invalid or expired/);
  assert.throws(() => service.save(actor, previewToken, '0'.repeat(64)), /invalid or expired/);
  assert.equal(saveCalls, 2, 'tampering must not reach canonical evidence');

  connection = { ...connection, generation: 'generation-2' };
  assert.throws(() => service.save(actor, previewToken, preview.previewDigest), /account changed/);
  connection = { accountId: 'x-account-2', generation: 'generation-1' };
  assert.throws(() => service.save(actor, previewToken, preview.previewDigest), /account changed/);
  connection = { accountId: 'x-account-1', generation: 'generation-1' };
  now += 5 * 60_000 + 1;
  assert.throws(() => service.save(actor, previewToken, preview.previewDigest), /invalid or expired/);

  returnedPost = null;
  await assert.rejects(() => service.preview(actor, post.id, '30_days'), /unavailable/);
  returnedPost = { ...post, textTruncated: true };
  await assert.rejects(() => service.preview(actor, post.id, '30_days'), /incomplete/);
  returnedPost = { ...post, id: '987654321' };
  await assert.rejects(() => service.preview(actor, post.id, '30_days'), /unavailable/);
  returnedPost = post;
  await assert.rejects(() => service.preview(actor, 'not-a-post', '30_days'), /valid X post ID/);

  let release!: () => void;
  const delayed = createAttestedXEvidence({ key: 'stable-local-test-key-with-at-least-32-bytes', evidence, now: () => now,
    connection: () => connection, readPost: async () => new Promise<XPostSnapshot>((resolve) => { release = () => resolve(post); }) });
  const pending = delayed.preview(actor, post.id, '30_days');
  connection = { ...connection, generation: 'generation-3' };
  release();
  await assert.rejects(pending, /connection changed during/);
  assert.equal(saveCalls, 2);
  console.log('X evidence provider attestation, encrypted restart token, replay, expiry and reconnect checks passed.');
}

void main();
