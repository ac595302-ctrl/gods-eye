import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createAttestedGmailEvidence, type GmailMessageSnapshot } from '../src/features/external-apps/server/connectors/attestedGmailEvidence';
import { createSealedEvidencePreview } from '../src/features/external-apps/server/connectors/sealedEvidencePreview';
import type { ConnectorEvidenceItem, ConnectorEvidenceService } from '../src/features/external-apps/server/connectors/connectorEvidenceService';

const key = 'stable-local-test-key-with-at-least-32-bytes';
let now = Date.parse('2026-09-26T12:01:00.000Z');
let connection = { accountId: 'owner@example.test', generation: 'generation-1' };
let message: GmailMessageSnapshot | null = {
  id: 'mail_123', labelIds: ['INBOX'], subject: 'Private briefing', from: 'Sender <sender@example.test>',
  receivedAt: '2026-09-26T12:00:00.000Z', bodyText: 'Private provider-backed text.',
};
let reads = 0;
let saves = 0;
let savedItem: ConnectorEvidenceItem | null = null;
const evidence = {
  preview({ item }: { item: ConnectorEvidenceItem }) {
    assert.equal(item.sensitivity, 'restricted');
    assert.equal(item.sourceUrl, undefined);
    return { schemaVersion: 1, connectorId: 'gmail', remoteId: item.remoteId, selectedText: item.text,
      policy: { materializeCanonical: false, automaticNeuralMapPromotion: false },
      previewDigest: createHash('sha256').update(JSON.stringify(item)).digest('hex') };
  },
  save({ item, previewDigest }: { item: ConnectorEvidenceItem; previewDigest: string }) {
    assert.equal(previewDigest, createHash('sha256').update(JSON.stringify(item)).digest('hex'));
    savedItem = item;
    saves += 1;
    return { state: saves === 1 ? 'created' : 'reused', sourceId: 'gmail-source',
      canonicalObjectsCreated: 0, canonicalRelationsCreated: 0, automaticReaderIntelProjection: false };
  },
  revokeItem() { throw new Error('not used'); },
} as unknown as ConnectorEvidenceService;
const create = () => createAttestedGmailEvidence({ key, evidence, now: () => now,
  connection: () => connection,
  readMessage: async (_actor, messageId) => { reads += 1; assert.equal(messageId, 'mail_123'); return message; },
});

async function main() {
  const actor = {};
  const service = create();
  const { preview, previewToken } = await service.preview(actor, 'mail_123', '30_days');
  assert.equal(reads, 1);
  assert.equal(preview.selectedText, message?.bodyText);
  assert.ok(!previewToken.includes('Private provider-backed text'));
  assert.equal(service.save(actor, previewToken, preview.previewDigest).state, 'created');
  assert.equal(create().save(actor, previewToken, preview.previewDigest).state, 'reused');
  assert.equal((savedItem as ConnectorEvidenceItem | null)?.connectionGeneration, 'generation-1');
  assert.equal(saves, 2);

  // Replacing the last two characters with AA can randomly leave an unchanged
  // valid token. Flip its first byte instead, guaranteeing an actual mutation.
  const tampered = `${previewToken[0] === 'A' ? 'B' : 'A'}${previewToken.slice(1)}`;
  assert.throws(() => service.save(actor, tampered, preview.previewDigest), /invalid or expired/);
  assert.throws(() => service.save(actor, previewToken, '0'.repeat(64)), /invalid or expired/);
  const xOpener = createSealedEvidencePreview('x', key, () => now);
  assert.throws(() => xOpener.open(previewToken), /invalid or expired/, 'tokens are purpose-separated by connector');
  connection = { ...connection, generation: 'generation-2' };
  assert.throws(() => service.save(actor, previewToken, preview.previewDigest), /account changed/);
  connection = { accountId: 'owner@example.test', generation: 'generation-1' };
  now += 5 * 60_000 + 1;
  assert.throws(() => service.save(actor, previewToken, preview.previewDigest), /invalid or expired/);
  assert.equal(saves, 2);

  message = { id: 'mail_123', labelIds: ['DRAFT'], bodyText: 'Editable content' };
  await assert.rejects(() => service.preview(actor, 'mail_123', '30_days'), /drafts cannot be saved/);
  message = { id: 'mail_123', labelIds: ['INBOX'], snippet: 'Metadata only' } as GmailMessageSnapshot;
  await assert.rejects(() => service.preview(actor, 'mail_123', '30_days'), /no bounded plain-text body/);
  message = null;
  await assert.rejects(() => service.preview(actor, 'mail_123', '30_days'), /unavailable/);
  await assert.rejects(() => service.preview(actor, 'bad id', '30_days'), /valid Gmail message ID/);
  console.log('Gmail evidence provider re-fetch, encrypted private snapshot, restart, draft and reconnect checks passed.');
}

void main();
