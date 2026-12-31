import assert from 'node:assert/strict';
import {
  FEATURE_DATA_CONTRACTS,
  FeatureDataRegistry,
  featureDataRegistry,
  getFeatureDataContract,
  previewFeatureDataConnection,
} from '../src/platform/featureDataRegistry';
import {
  createDataFlowQuarantineRecord,
  createDataFlowStream,
  createDataFlowSubscription,
  createDataLineageRecord,
} from '../src/types/dataFlow';
import { decideServerDataScope } from '../src/types/featureData';
import { FEATURE_MANIFEST } from '../src/platform/featureManifest';

const ref = (featureId: string, portId: string) => ({
  featureId,
  contractId: `${featureId}.data`,
  contractVersion: 1,
  portId,
});

assert.ok(FEATURE_DATA_CONTRACTS.length >= 10, 'priority cross-feature surfaces must have explicit contracts');
assert.equal(new Set(FEATURE_DATA_CONTRACTS.map((entry) => `${entry.id}@${entry.version}`)).size, FEATURE_DATA_CONTRACTS.length);
assert.ok(FEATURE_DATA_CONTRACTS.every((entry) => Object.isFrozen(entry) && Object.isFrozen(entry.inputPorts)));
assert.equal(getFeatureDataContract('unified-memory')?.inputPorts[0]?.id, 'ingest');

const contractByFeature = new Map(FEATURE_DATA_CONTRACTS.map((entry) => [entry.featureId, entry]));
assert.equal(contractByFeature.size, FEATURE_MANIFEST.length, 'every manifest feature must have exactly one canonical data contract');
for (const feature of FEATURE_MANIFEST) {
  const featureContract = contractByFeature.get(feature.id);
  assert.ok(featureContract, `missing data contract for ${feature.id}`);
  assert.equal(featureContract.id, `${feature.id}.data`);
  assert.ok(featureContract.inputPorts.length > 0, `${feature.id} must declare an input boundary`);
  assert.ok(featureContract.outputPorts.length > 0, `${feature.id} must declare an output boundary`);
  assert.ok(featureContract.inputPorts.every((port) => port.direction === 'input'));
  assert.ok(featureContract.outputPorts.every((port) => port.direction === 'output'));
  assert.ok([...featureContract.inputPorts, ...featureContract.outputPorts].every((port) => (
    port.acceptedPacketKinds.length > 0
    && port.sensitivity.allowed.length > 0
    && port.actions.length > 0
    && Array.isArray(port.requiredPermissionScopes)
  )), `${feature.id} ports must be explicit about packet kinds, sensitivity, actions, and permission scopes`);
  if (feature.status === 'planned') assert.equal(featureContract.status, 'draft');
  else if (feature.status === 'disabled') assert.equal(featureContract.status, 'retired');
  else assert.equal(featureContract.status, 'published');
  assert.equal(Boolean(featureContract.publishedAt), featureContract.status === 'published');
}

const globalToMemory = previewFeatureDataConnection(ref('global-feed', 'news-records'), ref('unified-memory', 'ingest'));
assert.equal(globalToMemory?.compatible, true);
assert.ok(globalToMemory?.sharedPacketKinds.includes('global-feed'));

const wrongDirection = previewFeatureDataConnection(ref('unified-memory', 'ingest'), ref('global-feed', 'news-records'));
assert.equal(wrongDirection?.compatible, false);
assert.ok(wrongDirection?.issues.some((entry) => entry.code === 'source_not_output'));

const clone = new FeatureDataRegistry(FEATURE_DATA_CONTRACTS);
assert.equal(clone.register(FEATURE_DATA_CONTRACTS[0]!), FEATURE_DATA_CONTRACTS[0]);
assert.throws(() => clone.register({ ...FEATURE_DATA_CONTRACTS[0]!, contentHash: 'different' }), /different content/);

const missingScope = decideServerDataScope({ sourceFeatureId: 'global-feed' }, { knownFeatureIds: featureDataRegistry.knownFeatureIds() });
assert.equal(missingScope.disposition, 'quarantined');
assert.ok(missingScope.reasons.some((entry) => entry.code === 'missing_retention'));
assert.ok(missingScope.reasons.some((entry) => entry.code === 'missing_provenance'));

const acceptedScope = decideServerDataScope({
  workspaceId: 'workspace-1',
  sessionId: 'session-1',
  sourceFeatureId: 'global-feed',
  sourcePortId: 'news-records',
  packetSchema: { id: 'gods-eye.intelligence-record', version: 1 },
  sensitivity: 'public',
  retention: '30_days',
  deletionPolicy: 'source_cascade',
  policyVersion: 1,
  allowedConsumerFeatureIds: ['unified-memory'],
  provenance: [{ sourceFeatureId: 'global-feed', sourcePortId: 'news-records', method: 'direct', capturedAt: '2026-07-21T00:00:00.000Z', confidence: 0.98 }],
}, { knownFeatureIds: featureDataRegistry.knownFeatureIds(), approvedAt: '2026-07-21T00:00:01.000Z' });
assert.equal(acceptedScope.disposition, 'accepted');
assert.ok(Object.isFrozen(acceptedScope.envelope));
assert.throws(() => { (acceptedScope.envelope.allowedConsumerFeatureIds as string[]).push('reader'); }, TypeError);

const stream = createDataFlowStream({
  id: 'global-news', version: 1, label: 'Global news', status: 'published', source: ref('global-feed', 'news-records'),
  schema: { id: 'gods-eye.intelligence-record', version: 1 }, packetKinds: ['global-feed'], sensitivity: ['public'], maxAgeMs: 21_600_000,
});
const subscription = createDataFlowSubscription({
  id: 'global-to-memory', version: 1, label: 'Global to memory', status: 'published', streamId: stream.id, streamVersion: stream.version,
  destination: ref('unified-memory', 'ingest'), delivery: { mode: 'push', maxBatchSize: 100, maxAttempts: 3 },
  requiredPermissionScopes: ['memory:ingest'],
});
assert.ok(stream.contentHash.startsWith('flow:'));
assert.ok(subscription.contentHash.startsWith('flow:'));
assert.ok(Object.isFrozen(subscription.delivery));

const lineage = createDataLineageRecord({
  id: 'lineage-1', packetInstanceId: 'instance-1', scopeEnvelopeId: acceptedScope.envelope.envelopeId,
  recordedAt: '2026-07-21T00:00:02.000Z',
  edges: [{ id: 'edge-1', kind: 'emitted_by', from: 'packet-1', to: 'global-feed', recordedAt: '2026-07-21T00:00:02.000Z' }],
});
assert.ok(lineage.contentHash.startsWith('lineage:'));
const quarantine = createDataFlowQuarantineRecord({
  createdAt: '2026-07-21T00:00:03.000Z', status: 'pending', reasons: [{ code: 'scope_missing', message: 'Scope missing.', severity: 'error' }],
});
assert.ok(quarantine.id.startsWith('quarantine:'));

console.log('Feature data registry, scope, flow, and lineage tests passed.');
