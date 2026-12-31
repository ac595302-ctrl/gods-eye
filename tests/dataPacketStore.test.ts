import assert from 'node:assert/strict';
import test from 'node:test';
import { DataPacketStore, createCanonicalDataPacketDestinationDispatcher } from '../src/platform/data-plane/server/dataPacketStore';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';

const source = { featureId: 'global-feed', contractId: 'global-feed.data', contractVersion: 1, portId: 'news-records' };
const destination = { featureId: 'unified-memory', contractId: 'unified-memory.data', contractVersion: 1, portId: 'ingest' };
const recipeInput = {
  id: 'global-news-memory', label: 'Global news memory packet',
  sources: [source], sourceSelectors: [{ id: 'has-title', sourceIndex: 0, path: 'title', operator: 'exists' as const }],
  destinations: [destination],
  fieldMappings: [
    { id: 'title', sourcePath: 'title', destinationPath: 'label', required: true },
    { id: 'type', sourcePath: 'type', destinationPath: 'type', required: false, defaultValue: 'event' },
  ],
  transforms: [{ id: 'normalize-title', version: 1, fieldMappingIds: ['title'], operation: 'normalize_text' as const }],
  joins: [], aliases: [], ontology: [{ sourceType: 'story', canonicalType: 'event', confidence: 1 }],
  outputSchema: { id: 'gods-eye.graph-record', version: 1, schema: { type: 'object', required: ['label', 'type'], properties: { label: { type: 'string' }, type: { type: 'string' } }, additionalProperties: false } },
  provenanceRequirements: { minimumRecords: 1, allowedMethods: ['direct' as const], requireEvidenceReferences: true, requireSourceRecordIds: true, minimumConfidence: 0.7 },
  sensitivity: 'internal' as const, retention: '30_days' as const, freshness: { maxSourceAgeMs: 60_000, packetTtlMs: 300_000 },
  allowedDestinationFeatureIds: ['unified-memory'], requiredPermissionScopes: ['memory:ingest'], onPolicyFailure: 'quarantine' as const,
};

const runInput = (idempotencyKey: string, observedAt = '2026-07-21T12:00:00.000Z') => ({
  workspaceId: 'workspace-1', sessionId: 'session-1', recipeId: recipeInput.id, packetKind: 'event', idempotencyKey,
  actorId: 'operator-1', grantedPermissionScopes: ['memory:ingest'], now: '2026-07-21T12:00:30.000Z',
  scope: {
    workspaceId: 'workspace-1', sessionId: 'session-1', sourceFeatureId: source.featureId, sourcePortId: source.portId,
    packetSchema: { id: 'gods-eye.graph-record', version: 1 }, sensitivity: 'internal' as const, retention: '30_days' as const,
    deletionPolicy: 'source_cascade' as const, policyVersion: 1, allowedConsumerFeatureIds: ['unified-memory'],
    provenance: [{ sourceFeatureId: source.featureId, sourcePortId: source.portId, sourceRecordId: 'news-1', method: 'direct' as const, capturedAt: observedAt, confidence: 0.9 }],
  },
  records: [{ sourceIndex: 0, sourceRecordId: 'news-1', observedAt, evidenceReferences: ['evidence:news-1'], payload: { title: '  Major   event  ', type: 'story' }, provenance: [{ sourceFeatureId: source.featureId, sourcePortId: source.portId, sourceRecordId: 'news-1', method: 'direct' as const, capturedAt: observedAt, confidence: 0.9 }] }],
});

test('packet recipes publish, execute with durable lineage, replay idempotently, and quarantine stale input', async () => {
  const store = new DataPacketStore(':memory:');
  try {
    const draft = store.createRecipeDraft(recipeInput);
    assert.equal(draft.lifecycleStatus, 'draft');
    assert.equal(draft.preview.compatible, true);
    const published = store.publishRecipe(recipeInput.id, 1);
    assert.equal(published.lifecycleStatus, 'published');

    const result = await store.executeRecipe(runInput('run-1'));
    assert.equal(result.run.status, 'completed');
    assert.equal(result.packets.length, 1);
    assert.deepEqual(result.packets[0]?.payload, { label: 'Major event', type: 'event' });
    assert.deepEqual(result.packets[0]?.transformationLineage.map((step) => step.kind), ['selector', 'map', 'map', 'ontology', 'transform', 'validate', 'deliver']);
    assert.equal(result.lineage.length, 1);
    assert.ok(result.lineage[0]?.edges.some((edge) => edge.kind === 'emitted_by'));
    assert.ok(result.lineage[0]?.edges.some((edge) => edge.kind === 'bound_to'));
    assert.ok(!result.lineage[0]?.edges.some((edge) => edge.kind === 'delivered_to'));
    assert.equal(store.getPacket(result.packets[0]!.id).packet.contentHash, result.packets[0]!.contentHash);

    const replay = await store.executeRecipe(runInput('run-1'));
    assert.equal(replay.replayed, true);
    assert.equal(replay.run.id, result.run.id);
    await assert.rejects(
      () => store.executeRecipe({ ...runInput('run-1'), packetKind: 'different-kind' }),
      /idempotency key was already used with a different packet-run request/,
    );

    const stale = await store.executeRecipe(runInput('stale-1', '2026-07-21T11:00:00.000Z'));
    assert.equal(stale.run.status, 'quarantined');
    assert.ok(stale.quarantine.some((record) => record.reasons.some((reason) => reason.code === 'source_stale')));
    const resolved = store.resolveQuarantine(stale.quarantine[0]!.id, 'discarded', 'operator-1', 'Confirmed stale source.');
    assert.equal(resolved?.status, 'discarded');
  } finally { store.close(); }
});

test('packet recipe compare and rollback preserve immutable historical versions', () => {
  const store = new DataPacketStore(':memory:');
  try {
    store.publishRecipe(recipeInput.id, store.createRecipeDraft(recipeInput).recipe.version);
    const second = store.createRecipeDraft({ ...recipeInput, label: 'Global news memory packet v2', freshness: { maxSourceAgeMs: 30_000, packetTtlMs: 120_000 } });
    store.publishRecipe(recipeInput.id, second.recipe.version);
    const comparison = store.compareRecipeVersions(recipeInput.id, 1, 2);
    assert.ok(comparison.changes.some((change) => change.path === 'freshness.maxSourceAgeMs'));
    assert.equal(store.getRecipe(recipeInput.id, 1).lifecycleStatus, 'retired');
    const rollback = store.rollbackRecipe(recipeInput.id, 2, 1);
    assert.equal(rollback.recipe.version, 3);
    assert.equal(rollback.rollbackOfVersion, 1);
    assert.equal(rollback.lifecycleStatus, 'published');
    assert.equal(store.getRecipe(recipeInput.id, 2).recipe.freshness.maxSourceAgeMs, 30_000);
  } finally { store.close(); }
});

test('packet execution fails closed for missing permission and invalid scope', async () => {
  const store = new DataPacketStore(':memory:');
  try {
    store.publishRecipe(recipeInput.id, store.createRecipeDraft(recipeInput).recipe.version);
    await assert.rejects(() => store.executeRecipe({ ...runInput('denied'), grantedPermissionScopes: [] }), /Missing packet execution permission/);
    const invalid = await store.executeRecipe({ ...runInput('bad-scope'), scope: { ...runInput('bad-scope').scope, workspaceId: undefined } });
    assert.equal(invalid.run.status, 'quarantined');
    assert.ok(invalid.quarantine.some((record) => record.reasons.some((reason) => reason.code === 'missing_required_scope_field')));

    const provenanceMismatchInput = runInput('bad-provenance');
    const provenanceMismatch = await store.executeRecipe({
      ...provenanceMismatchInput,
      records: provenanceMismatchInput.records.map((record) => ({
        ...record,
        provenance: record.provenance.map((entry) => ({ ...entry, sourceFeatureId: 'sports-command' })),
      })),
    });
    assert.equal(provenanceMismatch.run.status, 'quarantined');
    assert.ok(provenanceMismatch.quarantine.some((record) => record.reasons.some((reason) => reason.code === 'provenance_source_mismatch')));
  } finally { store.close(); }
});

test('destination delivery is immutable, auditable, and fails the run when the adapter fails', async () => {
  const delivered: string[] = [];
  const success = new DataPacketStore(':memory:', undefined, async ({ packet }) => {
    delivered.push(packet.id);
    return { status: 'delivered', attemptedAt: '2026-07-21T12:00:31.000Z', receiptId: `receipt:${packet.id}` };
  });
  try {
    success.publishRecipe(recipeInput.id, success.createRecipeDraft(recipeInput).recipe.version);
    const result = await success.executeRecipe(runInput('delivered-1'));
    assert.equal(result.run.status, 'completed');
    assert.deepEqual(delivered, [result.packets[0]!.id]);
    assert.equal(result.packets[0]!.destinationBindings[0]?.deliveryStatus, 'delivered');
    assert.ok(result.lineage[0]?.edges.some((edge) => edge.kind === 'delivered_to'));
    const ledger = success.listDeliveries({ packetId: result.packets[0]!.id });
    assert.equal(ledger.records.length, 1);
    assert.equal(ledger.records[0]?.status, 'delivered');
    assert.equal(ledger.records[0]?.receipt_id, `receipt:${result.packets[0]!.id}`);
  } finally { success.close(); }

  const failed = new DataPacketStore(':memory:', undefined, async () => {
    throw new Error('destination unavailable');
  });
  try {
    failed.publishRecipe(recipeInput.id, failed.createRecipeDraft(recipeInput).recipe.version);
    const result = await failed.executeRecipe(runInput('failed-1'));
    assert.equal(result.run.status, 'failed');
    assert.equal(result.packets[0]!.destinationBindings[0]?.deliveryStatus, 'failed');
    assert.ok(!result.lineage[0]?.edges.some((edge) => edge.kind === 'delivered_to'));
    const ledger = failed.listDeliveries({ runId: result.run.id });
    assert.equal(ledger.records[0]?.status, 'failed');
    assert.equal(ledger.records[0]?.error, 'destination unavailable');
  } finally { failed.close(); }
});

test('the canonical Unified Memory adapter materializes an idempotent governed projection', async () => {
  const memory = new IntelRuntimeStore(':memory:');
  const store = new DataPacketStore(':memory:', undefined, createCanonicalDataPacketDestinationDispatcher(memory));
  try {
    store.publishRecipe(recipeInput.id, store.createRecipeDraft(recipeInput).recipe.version);
    const result = await store.executeRecipe(runInput('memory-projection-1'));
    const delivery = store.listDeliveries({ runId: result.run.id }).records[0];
    assert.equal(delivery?.status, 'delivered');
    const sources = memory.listWorldMemorySources({ datasetId: `packet-recipe:${recipeInput.id}@1`, limit: 20 });
    assert.equal(sources.total, 1);
    assert.equal(sources.sources[0]?.id, delivery?.receipt_id);
    assert.equal(sources.sources[0]?.sourceApp, 'global-feed');
    assert.equal(sources.sources[0]?.sensitivity, 'internal');
    assert.equal(sources.sources[0]?.metadata?.packetId, result.packets[0]!.id);
    await store.executeRecipe(runInput('memory-projection-2'));
    assert.equal(memory.listWorldMemorySources({ datasetId: `packet-recipe:${recipeInput.id}@1`, limit: 20 }).total, 1, 'stable packet ids must prevent duplicate memory projections');
  } finally { store.close(); memory.close(); }
});

test('governed projections inherit stricter scope and preserve independent input receipts', async () => {
  const memory = new IntelRuntimeStore(':memory:');
  const store = new DataPacketStore(':memory:', undefined, createCanonicalDataPacketDestinationDispatcher(memory));
  try {
    store.publishRecipe(recipeInput.id, store.createRecipeDraft(recipeInput).recipe.version);
    const run = runInput('baseline');
    const first = await store.executeRecipe(run);
    const receipt = (result: typeof first) => String(store.listDeliveries({runId:result.run.id}).records[0]?.receipt_id);
    const baseline = receipt(first);

    const limited = await store.executeRecipe({
      ...run,idempotencyKey:'restricted',scope:{...run.scope,sensitivity:'restricted'},
    });
    assert.equal(limited.packets[0]?.sensitivity,'restricted');
    const protectedSource = memory.getWorldMemorySourceById(receipt(limited));
    assert.equal(protectedSource?.sensitivity,'restricted');
    assert.equal((protectedSource?.metadata.policyEnvelope as {modelProcessing?:string})?.modelProcessing,'prohibited');
    assert.notEqual(receipt(limited),baseline,'the narrow scope must not overwrite another scope');
    assert.equal(memory.getWorldMemorySourceById(baseline)?.sensitivity,'internal');

    const anotherInput = await store.executeRecipe({
      ...run,idempotencyKey:'different-source',
      records:run.records.map(record=>({...record,sourceRecordId:'news-2',evidenceReferences:['evidence:news-2'],
        provenance:record.provenance.map(proof=>({...proof,sourceRecordId:'news-2'}))})),
    });
    assert.notEqual(receipt(anotherInput),baseline,'matching transformed text is not shared source identity');
    const repeated = await store.executeRecipe({...run,idempotencyKey:'later',now:'2026-07-21T12:00:31.000Z'});
    assert.equal(receipt(repeated),baseline,'same inputs and scope keep the same receipt');
  } finally { store.close(); memory.close(); }
});
