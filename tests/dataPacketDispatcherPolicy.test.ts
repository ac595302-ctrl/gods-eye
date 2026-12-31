import assert from 'node:assert/strict';
import { createCanonicalDataPacketDestinationDispatcher } from '../src/platform/data-plane/server/dataPacketStore';

// F-028: governed packets delivered to unified-memory/ingest took a weaker policy than the
// shared app-data adapter: restricted packets were 'local_only' for models (not prohibited)
// and internal/sensitive ones were 'allowed' for cloud models. They now share its floor.
const captured: any[] = [];
const dispatch = createCanonicalDataPacketDestinationDispatcher({ ingestWorldMemoryPacket: (packet: any) => { captured.push(packet); return { source: { id: 'src-' + captured.length } } as any; } });
const packet = (sensitivity: string) => ({ id: 'pkt-' + sensitivity, runId: 'run', recipe: { id: 'recipe', version: 1 }, payload: { title: 'Fixture ' + sensitivity }, payloadDigest: 'digest-' + sensitivity,
  packetKind: 'graph-record', sourceRecords: [{ sourceFeatureId: 'analytics' }], workspaceId: 'w', sessionId: 's', sensitivity, retention: '30_days', scopeEnvelopeId: 'scope',
  destinationBindings: [{ featureId: 'unified-memory', portId: 'ingest' }], evidenceReferences: [], confidence: 1, generatedAt: new Date(0).toISOString() } as any);
const policyFor = async (sensitivity: string) => { await dispatch({ packet: packet(sensitivity), destination: { featureId: 'unified-memory', portId: 'ingest' } as any, actorId: 'operator' }); return captured.at(-1).policy; };
assert.deepEqual([(await policyFor('restricted')).modelProcessing, (await policyFor('restricted')).exportPolicy], ['prohibited', 'prohibited'], 'restricted is never given to a model or exported');
for (const sensitivity of ['internal', 'sensitive']) {
  const policy = await policyFor(sensitivity);
  assert.equal(policy.modelProcessing, 'local_only', `${sensitivity} stays local, as saved app data does`);
  assert.equal(policy.exportPolicy, 'restricted');
}
assert.deepEqual([(await policyFor('public')).modelProcessing, (await policyFor('public')).exportPolicy], ['allowed', 'allowed']);
const other = await dispatch({ packet: packet('internal'), destination: { featureId: 'analytics', portId: 'records' } as any, actorId: 'operator' });
assert.equal(other.status, 'pending', 'ports without a receiver stay pending, not delivered');
console.log('Governed packets reach Unified Memory under the shared app-data policy floor.');
