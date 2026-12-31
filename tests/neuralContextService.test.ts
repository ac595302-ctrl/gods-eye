import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AlcoMarketStore } from '../src/features/stock-desk/server/market/store';
import { NeuralContextService } from '../src/features/neural-map/server/context/neuralContextService';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import type { NeuralContextAuthorization, NeuralContextRequest } from '../src/types/neuralContext';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-neural-context-'));
const store = new AlcoMarketStore(path.join(tempDir, 'context.sqlite'));
const instrument = store.upsertInstrument({
  id: 'instrument-context-1', symbol: 'CTX', mic: 'XNAS', exchange: 'Nasdaq', assetClass: 'equity', currency: 'USD', name: 'Context Systems',
});
store.appendObservation({
  id: 'context-observation-1', instrumentId: instrument.id, kind: 'quote', observedAt: '2026-07-21T14:00:00.000Z', provider: 'observed-feed',
  sourceQuality: 'observed', sensitivity: 'internal', provenance: { endpoint: '/quote' }, value: { price: 42.1 },
});
store.appendObservation({
  id: 'context-observation-2', instrumentId: instrument.id, kind: 'flow-estimate', observedAt: '2026-07-21T14:00:01.000Z', provider: 'model',
  sourceQuality: 'estimated', sensitivity: 'internal', modelVersion: 'flow/v1', provenance: { packet: 'p1' }, value: { net: 10_000 },
});
store.upsertSourceHealth({
  provider: 'observed-feed', instrumentId: instrument.id, kind: 'quote', status: 'healthy', sourceQuality: 'observed',
  lastAttemptAt: '2026-07-21T14:00:02.000Z', lastSuccessAt: '2026-07-21T14:00:02.000Z', consecutiveFailures: 0, detail: {},
});

const authorization: NeuralContextAuthorization = {
  authorizationId: 'authorization-1', actorId: 'operator-1', workspaceId: 'workspace-1', sessionId: 'session-1',
  allowedViews: ['knowledge'], allowedFeatureIds: ['alco-market'], allowedInstrumentIds: [instrument.id], allowAllInstruments: false,
  maxSensitivity: 'internal', maxNodes: 3, maxEdges: 2, maxTokenBudget: 8_000, includeRawSamples: false,
  issuedAt: '2026-07-21T00:00:00.000Z', expiresAt: '2099-07-21T00:00:00.000Z', provenance: { policy: 'test' },
};
const request: NeuralContextRequest = {
  workspaceId: 'workspace-1', view: 'knowledge', selection: { featureIds: ['alco-market'], instrumentIds: [instrument.id] },
  expansion: { depth: 1, maxNodes: 3, maxEdges: 2 }, includeEvidence: true, includeRawSamples: false, tokenBudget: 8_000,
};
const service = new NeuralContextService(store);
const packet = service.getAlcoMarketContext(request, authorization);
assert.equal(packet.workspaceId, 'workspace-1');
assert.equal(packet.selectedNodes.length, 3);
assert.equal(packet.selectedEdges.length, 2);
assert.equal(packet.observedEstimatedBreakdown.observed, 1);
assert.equal(packet.observedEstimatedBreakdown.estimated, 1);
assert.equal(packet.selectedNodes.some((node) => 'value' in node.data), false, 'raw values remain redacted');
assert.equal(packet.selectedNodes.some((node) => 'valueDigest' in node.data), true);
assert.equal(packet.sourceHealth[0]?.status, 'healthy');
assert.equal(store.getNeuralContextPacket(packet.id).digest, packet.digest);

assert.throws(() => service.query({ ...request, workspaceId: 'workspace-2' }, authorization), /Workspace scope/);
assert.throws(() => service.query({ ...request, includeRawSamples: true }, authorization), /Raw samples are not authorized/);
assert.throws(() => service.query({ ...request, selection: { featureIds: ['alco-market'], instrumentIds: ['not-authorized'] } }, authorization), /instrument scopes/);
assert.throws(() => service.query(request, null), /authorization is required/);
assert.equal(store.listNeuralContextAudit({ workspaceId: 'workspace-1' }).some((event) => event.status === 'denied'), true);

const second = service.query({ ...request, timeWindow: { from: '2026-07-21T14:00:01.000Z' } }, authorization);
const comparison = service.compare({ workspaceId: 'workspace-1', leftPacketId: packet.id, rightPacketId: second.id }, authorization);
assert.equal(comparison.leftPacketId, packet.id);
assert.equal(comparison.removedNodeIds.length, 1);

const memoryStore = new IntelRuntimeStore(path.join(tempDir, 'memory.sqlite'));
const report = memoryStore.upsertWorldMemoryObject({
  kind: 'evidence', displayLabel: 'Northstar primary report', description: 'A source-bounded report about the Northstar event.',
  sensitivity: 'internal', metadata: { sourceApp: 'global-feed' },
});
const event = memoryStore.upsertWorldMemoryObject({
  kind: 'event', displayLabel: 'Northstar launch event', description: 'The canonical Northstar event record.',
  sensitivity: 'internal', metadata: { sourceApp: 'global-feed' },
});
const relation = memoryStore.upsertWorldMemoryRelation({
  sourceObjectId: report.id, targetObjectId: event.id, relationType: 'mentions', status: 'verified', confidence: 0.91,
  evidence: [{ sourceId: report.id, excerpt: 'Northstar launch event' }],
});
const generalizedService = new NeuralContextService(store, { memoryStore });
const generalizedAuthorization: NeuralContextAuthorization = {
  ...authorization,
  authorizationId: 'authorization-generalized',
  allowedViews: ['knowledge'],
  allowedFeatureIds: ['unified-memory', 'global-feed'],
  allowedInstrumentIds: [],
  maxNodes: 20,
  maxEdges: 20,
};
const knowledgePacket = generalizedService.query({
  workspaceId: 'workspace-1', view: 'knowledge',
  selection: { featureIds: ['unified-memory'], nodeIds: [report.id, event.id] },
  expansion: { depth: 1, maxNodes: 10, maxEdges: 10 }, includeEvidence: true, tokenBudget: 8_000,
}, generalizedAuthorization);
assert.deepEqual(new Set(knowledgePacket.selectedNodes.map((node) => node.id)), new Set([report.id, event.id]));
assert.equal(knowledgePacket.selectedEdges[0]?.id, relation.id);
assert.equal(knowledgePacket.selectedEdges[0]?.provenance.evidence instanceof Array, true);
assert.equal(knowledgePacket.budgets.maxNodes, 10);
assert.deepEqual(knowledgePacket.selectedFeatureIds, ['unified-memory']);
assert.equal(knowledgePacket.selectedNodes.some((node) => 'metadata' in node.data), false, 'raw memory metadata stays redacted');

assert.throws(() => generalizedService.query({
  workspaceId: 'workspace-1', view: 'knowledge', selection: { featureIds: ['not-authorized'] }, tokenBudget: 8_000,
}, generalizedAuthorization), /feature scopes/);

memoryStore.close();
store.close();
fs.rmSync(tempDir, { recursive: true, force: true });
console.log('Neural Context service tests passed');
