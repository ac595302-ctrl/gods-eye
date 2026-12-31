import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import { createWorldMemoryIngressEnvelope } from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-authority-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(directory, 'world-memory');
const runtimePath = path.join(directory, 'runtime.sqlite');
let store = new IntelRuntimeStore(runtimePath);

try {
  const envelope = {
    schemaVersion: 2 as const,
    idempotencyKey: 'authority-test-stable-observation',
    producerId: 'legacy-client-bridge',
    originClass: 'app_snapshot' as const,
    requestedProjectionPolicy: 'observations_only' as const,
    packet: {
      id: 'authority-source-1',
      title: 'stable lowercase observation',
      sourceApp: 'authority-test',
      sourceKind: 'app_data' as const,
      text: 'lowercase operational observation without named entities.',
    },
  };
  const first = store.ingestWorldMemoryEnvelopeV2(envelope);
  assert.equal(first.replayed, false);
  assert.equal(first.receipt.status, 'completed');
  assert.equal(first.outcome, 'created');
  assert.ok(first.receipt.deliveryKey);
  assert.equal(first.receipt.sourceId, 'authority-source-1');
  const replay = store.ingestWorldMemoryEnvelopeV2(envelope);
  assert.equal(replay.replayed, true);
  assert.equal(replay.receipt.id, first.receipt.id);
  assert.equal(replay.outcome, 'reused');
  assert.equal(replay.result?.source.id, first.result?.source.id);
  const crossKeyReplay = store.ingestWorldMemoryEnvelopeV2({
    ...envelope,
    idempotencyKey: 'authority-test-different-transport-key',
    packet: { ...envelope.packet, metadata: { capturedAt: 'later', action: 'reconcile', bridgeAttempts: 4, bridgeFailureCode: 'http-409', lastBridgeError: 'A transient source failure' } },
  });
  assert.equal(crossKeyReplay.replayed, true, 'semantic delivery identity must deduplicate different transport keys');
  assert.equal(crossKeyReplay.receipt.id, first.receipt.id);
  assert.equal(crossKeyReplay.outcome, 'reused');

  // A server restart must retain both the receipt and the materialized result.
  store.close();
  store = new IntelRuntimeStore(runtimePath);
  const restartReplay = store.ingestWorldMemoryEnvelopeV2(envelope);
  assert.equal(restartReplay.replayed, true);
  assert.equal(restartReplay.receipt.id, first.receipt.id);
  assert.ok(restartReplay.result?.source);

  assert.throws(
    () => store.ingestWorldMemoryEnvelopeV2({ ...envelope, packet: { ...envelope.packet, text: 'changed content' } }),
    (error: unknown) => (error as { statusCode?: number }).statusCode === 409,
  );
  const unchangedAfterConflict = store.getWorldMemoryIngressReceipt(envelope.idempotencyKey);
  assert.equal(unchangedAfterConflict?.status, 'completed', 'rejected idempotency reuse must not corrupt the original receipt');
  assert.equal(unchangedAfterConflict?.outcome, 'created');
  assert.equal(unchangedAfterConflict?.contentRevision, first.receipt.contentRevision);

  const imageRevision = store.ingestWorldMemoryEnvelopeV2({
    ...envelope,
    idempotencyKey: 'authority-image-revision-old',
    packet: { ...envelope.packet, metadata: { imageUrl: 'https://images.example.test/old.jpg' } },
  });
  const imageUpgrade = store.ingestWorldMemoryEnvelopeV2({
    ...envelope,
    idempotencyKey: 'authority-image-revision-new',
    packet: { ...envelope.packet, metadata: { imageUrl: 'https://images.example.test/new.jpg' } },
  });
  assert.equal(imageUpgrade.outcome, 'updated');
  assert.equal(imageUpgrade.result?.source.id, imageRevision.result?.source.id, 'image-only updates must retain the source identity');
  assert.notEqual(imageUpgrade.receipt.contentRevision, imageRevision.receipt.contentRevision, 'image-only updates must get a new semantic revision');

  const structuredRevision = store.ingestWorldMemoryEnvelopeV2({
    ...envelope,
    idempotencyKey: 'authority-structured-revision-a',
    packet: {
      ...envelope.packet,
      metadata: { evidence: { citation: 'source-a' } },
    },
  });
  const structuredRevisionUpdate = store.ingestWorldMemoryEnvelopeV2({
    ...envelope,
    idempotencyKey: 'authority-structured-revision-b',
    packet: {
      ...envelope.packet,
      metadata: { evidence: { citation: 'source-b' } },
    },
  });
  assert.equal(structuredRevision.replayed, false);
  assert.equal(structuredRevisionUpdate.outcome, 'updated', 'structured evidence must create a new source revision even when text is unchanged');
  assert.notEqual(structuredRevisionUpdate.receipt.contentRevision, structuredRevision.receipt.contentRevision);

  const policyRevisionUpdate = store.ingestWorldMemoryEnvelopeV2({
    ...envelope,
    idempotencyKey: 'authority-policy-revision',
    packet: {
      ...envelope.packet,
      policy: { exportPolicy: 'restricted' },
    },
  });
  assert.equal(policyRevisionUpdate.outcome, 'updated', 'policy-only changes must not take the unchanged-content early return');
  assert.notEqual(policyRevisionUpdate.receipt.policyRevision, structuredRevisionUpdate.receipt.policyRevision);

  const versionTwo = createWorldMemoryIngressEnvelope({
    id: 'authority-versioned-source',
    title: 'Versioned observation',
    sourceApp: 'authority-test',
    sourceKind: 'app_data',
    text: 'newer source revision',
  }, { sourceRevision: 'source-v2', sourceRevisionNumber: 2 });
  const acceptedVersionTwo = store.ingestWorldMemoryEnvelopeV2(versionTwo);
  assert.equal(acceptedVersionTwo.outcome, 'created');
  const versionOne = createWorldMemoryIngressEnvelope({
    ...versionTwo.packet,
    text: 'older source revision',
  }, { sourceRevision: 'source-v1', sourceRevisionNumber: 1 });
  const staleVersion = store.ingestWorldMemoryEnvelopeV2({
    ...versionOne,
    idempotencyKey: 'authority-versioned-source-old-arrival',
  });
  assert.equal(staleVersion.outcome, 'stale');
  assert.equal(staleVersion.receipt.status, 'completed');
  assert.equal(staleVersion.result, undefined);
  assert.equal(store.ingestWorldMemoryEnvelopeV2(versionTwo).outcome, 'reused');
  const conflictingSameNumber = createWorldMemoryIngressEnvelope({
    ...versionTwo.packet,
    text: 'different content with reused revision number',
  }, { sourceRevision: 'source-v2', sourceRevisionNumber: 2 });
  assert.throws(
    () => store.ingestWorldMemoryEnvelopeV2({ ...conflictingSameNumber, idempotencyKey: 'authority-versioned-source-conflict' }),
    (error: unknown) => (error as { statusCode?: number }).statusCode === 409,
  );

  const concurrentStore = new IntelRuntimeStore(runtimePath);
  const concurrentEnvelope = createWorldMemoryIngressEnvelope({
    id: 'authority-concurrent-source',
    title: 'Concurrent observation',
    sourceApp: 'authority-test',
    sourceKind: 'app_data',
    text: 'one durable source from competing callers',
  });
  const concurrentResults = await Promise.all([
    Promise.resolve(store.ingestWorldMemoryEnvelopeV2(concurrentEnvelope)),
    Promise.resolve(concurrentStore.ingestWorldMemoryEnvelopeV2({ ...concurrentEnvelope, idempotencyKey: 'authority-concurrent-other-key' })),
  ]);
  assert.equal(concurrentResults[0].receipt.id, concurrentResults[1].receipt.id);
  assert.equal(concurrentResults.filter((result) => result.replayed).length, 1);
  concurrentStore.close();

  const deletedPacket = {
    id: 'authority-delete-source',
    title: 'Delete generation source',
    sourceApp: 'authority-test',
    sourceKind: 'app_data' as const,
    text: 'source to revoke',
  };
  const deletedDelivery = createWorldMemoryIngressEnvelope(deletedPacket);
  // This source predates receipts, so the following old arrival must be
  // rejected by the durable lifecycle generation rather than replaying a
  // previously completed receipt.
  store.ingestWorldMemoryPacket(deletedPacket);
  assert.equal(store.deleteWorldMemorySource(deletedPacket.id, { reason: 'authority-test-delete' }), true);
  const oldAfterDelete = store.ingestWorldMemoryEnvelopeV2({
    ...deletedDelivery,
    idempotencyKey: 'authority-delete-old-arrival',
  });
  assert.equal(oldAfterDelete.outcome, 'stale', 'a pre-delete delivery must not resurrect a tombstoned source');
  const restoredDelivery = createWorldMemoryIngressEnvelope(deletedPacket, { generation: 2 });
  const restored = store.ingestWorldMemoryEnvelopeV2(restoredDelivery);
  assert.equal(restored.outcome, 'updated');
  assert.equal(restored.result?.source.deletedAt, null, 'an explicitly newer generation may restore the source');
  assert.equal(store.deleteWorldMemorySource(deletedPacket.id, { reason: 'authority-test-revoke-after-restore' }), true);
  const revokedReplay = store.ingestWorldMemoryEnvelopeV2(restoredDelivery);
  assert.equal(revokedReplay.outcome, 'revoked', 'a completed delivery must remain revoked after a later lifecycle deletion');
  assert.equal(revokedReplay.result, undefined);

  assert.throws(
    () => store.ingestWorldMemoryEnvelopeV2({ ...envelope, idempotencyKey: 'server-only', producerId: 'canonical-news-ingest', originClass: 'raw_observation' }),
    /server-only/,
  );

  const beforeStructuredObservation = store.getWorldMemoryStatus();
  const structuredObservation = store.ingestWorldMemoryEnvelopeV2({
    schemaVersion: 2,
    idempotencyKey: 'authority-structured-candidate',
    producerId: 'intelligence-packet-reviewed',
    originClass: 'operator_assertion',
    requestedProjectionPolicy: 'stage_candidates',
    packet: {
      id: 'authority-structured-source',
      title: 'Authority structured candidate',
      sourceApp: 'intelligence-graph',
      sourceKind: 'app_data',
      text: 'Authority A is linked to Authority B.',
      entities: ['Authority A', 'Authority B'],
      metadata: {
        objects: [
          { id: 'candidate-a', label: 'Authority A', type: 'organization' },
          { id: 'candidate-b', label: 'Authority B', type: 'organization' },
        ],
        links: [{ source: 'candidate-a', target: 'candidate-b', type: 'linked_to' }],
      },
    },
  });
  const afterStructuredObservation = store.getWorldMemoryStatus();
  assert.equal(structuredObservation.receipt.projectionPolicy, 'stage_candidates');
  assert.equal(afterStructuredObservation.sourceCount, beforeStructuredObservation.sourceCount + 1);
  assert.equal(afterStructuredObservation.objectCount, beforeStructuredObservation.objectCount, 'V2 candidate ingress must stop before canonical object materialization');
  assert.equal(afterStructuredObservation.relationCount, beforeStructuredObservation.relationCount, 'V2 candidate ingress must stop before canonical relation materialization');

  const beforeFailedIngress = store.getWorldMemoryStatus();
  assert.throws(() => store.ingestWorldMemoryEnvelopeV2({
    ...envelope,
    idempotencyKey: 'failed-ingress',
    packet: {
      id: 'failed-ingress-source',
      title: 'packet without content',
      sourceApp: 'authority-test',
      sourceKind: 'app_data',
    },
  }), /requires text or chunks/i);
  const afterFailedIngress = store.getWorldMemoryStatus();
  assert.equal(afterFailedIngress.sourceCount, beforeFailedIngress.sourceCount, 'failed ingest must roll back source creation');
  assert.equal(afterFailedIngress.objectCount, beforeFailedIngress.objectCount, 'failed ingest must not create canonical objects');
  assert.equal(store.getWorldMemoryIngressReceipt('failed-ingress')?.status, 'failed', 'failure receipt must survive rollback');
  assert.equal(store.getWorldMemoryIngressReceipt('failed-ingress')?.outcome, 'retryable');

  const batch = {
    idempotencyKey: 'promotion-batch-1',
    producerId: 'entity-staging-review' as const,
    objects: [
      { clientRef: 'draft-a', object: { id: 'authority-object-a', kind: 'entity' as const, subtype: 'organization', displayLabel: 'Authority A' } },
      { clientRef: 'draft-b', object: { id: 'authority-object-b', kind: 'entity' as const, subtype: 'organization', displayLabel: 'Authority B' } },
    ],
    relations: [
      {
        clientRef: 'draft-link',
        sourceRef: 'draft-a',
        targetRef: 'draft-b',
        relation: {
          relationType: 'linked_to',
          label: 'linked to',
          confidence: 0.8,
          metadata: { operatorReviewed: true },
        },
      },
    ],
  };
  const promoted = store.commitWorldMemoryPromotionBatch(batch);
  assert.equal(promoted.replayed, false);
  assert.equal(promoted.objects.length, 2);
  assert.equal(promoted.relations.length, 1);
  assert.equal(promoted.objects.every((entry) => entry.object.reviewStatus === 'unreviewed'), true);
  assert.equal(promoted.relations[0]?.relation.status, 'draft');
  const promotedReplay = store.commitWorldMemoryPromotionBatch(batch);
  assert.equal(promotedReplay.replayed, true);
  assert.equal(promotedReplay.batchId, promoted.batchId);

  const invalid = store.commitWorldMemoryPromotionBatch({
    idempotencyKey: 'promotion-invalid-relation',
    producerId: 'entity-staging-review',
    objects: [],
    relations: [{ clientRef: 'bad-cause', sourceRef: 'authority-object-a', targetRef: 'authority-object-b', relation: { relationType: 'causes', confidence: 0.9 } }],
  });
  assert.equal(invalid.relations.length, 0);
  assert.equal(invalid.relationCandidates.length, 1);
  assert.match(invalid.relationCandidates[0]!.validationReason, /invalid|endpoint|evidence/);
} finally {
  store.close();
  fs.rmSync(directory, { recursive: true, force: true });
  delete process.env.GODS_EYE_WORLD_MEMORY_DIR;
}

console.log('World Memory server authority tests passed.');
