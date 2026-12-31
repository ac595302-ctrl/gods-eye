import assert from 'node:assert/strict';
import http from 'node:http';
import express, { type RequestHandler } from 'express';
import { registerDataPacketRoutes } from '../src/platform/data-plane/server/dataPacketRoutes';
import { DataPacketStore } from '../src/platform/data-plane/server/dataPacketStore';

const delivered: string[] = [];
const store = new DataPacketStore(':memory:', undefined, async ({ packet }) => {
  delivered.push(packet.id);
  return { status: 'delivered', attemptedAt: '2026-07-21T12:00:31.000Z', receiptId: `route:${packet.id}` };
});
const app = express();
app.use(express.json());
const permit: RequestHandler = (_req, _res, next) => next();
registerDataPacketRoutes(app, { requireLocalMutation: permit, requireSensitiveRead: permit, store });
const server = http.createServer(app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
assert.ok(address && typeof address === 'object');
const base = `http://127.0.0.1:${address.port}`;

const source = { featureId: 'global-feed', contractId: 'global-feed.data', contractVersion: 1, portId: 'news-records' };
const destination = { featureId: 'unified-memory', contractId: 'unified-memory.data', contractVersion: 1, portId: 'ingest' };
const observedAt = '2026-07-21T12:00:00.000Z';
const recipe = {
  id: 'route-news-memory', label: 'Route news memory packet', sources: [source], destinations: [destination],
  sourceSelectors: [], fieldMappings: [{ id: 'title', sourcePath: 'title', destinationPath: 'label', required: true }],
  transforms: [], joins: [], aliases: [], ontology: [],
  outputSchema: { id: 'gods-eye.graph-record', version: 1, schema: { type: 'object', required: ['label'], properties: { label: { type: 'string' } }, additionalProperties: false } },
  provenanceRequirements: { minimumRecords: 1, allowedMethods: ['direct'], requireEvidenceReferences: true, requireSourceRecordIds: true, minimumConfidence: 0.5 },
  sensitivity: 'internal', retention: '30_days', freshness: { maxSourceAgeMs: 60_000, packetTtlMs: 300_000 },
  allowedDestinationFeatureIds: ['unified-memory'], requiredPermissionScopes: ['memory:ingest'], onPolicyFailure: 'quarantine',
};

try {
  const malformed = await fetch(`${base}/api/data-packets/recipes/drafts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(malformed.status, 400);

  const draftResponse = await fetch(`${base}/api/data-packets/recipes/drafts`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-gods-eye-actor-id': 'route-operator' }, body: JSON.stringify(recipe),
  });
  assert.equal(draftResponse.status, 201);
  const draft = (await draftResponse.json() as any).recipe;
  assert.equal(draft.lifecycleStatus, 'draft');

  const publishResponse = await fetch(`${base}/api/data-packets/recipes/${recipe.id}/publish`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: draft.recipe.version }),
  });
  assert.equal(publishResponse.status, 200);

  const provenance = [{ sourceFeatureId: source.featureId, sourcePortId: source.portId, sourceRecordId: 'route-news-1', method: 'direct', capturedAt: observedAt, confidence: 0.9 }];
  const runBody = {
    workspaceId: 'route-workspace', sessionId: 'route-session', recipeId: recipe.id, packetKind: 'event', idempotencyKey: 'route-run-1',
    grantedPermissionScopes: ['memory:ingest'], now: '2026-07-21T12:00:30.000Z',
    scope: {
      workspaceId: 'route-workspace', sessionId: 'route-session', sourceFeatureId: source.featureId, sourcePortId: source.portId,
      packetSchema: { id: 'gods-eye.graph-record', version: 1 }, sensitivity: 'internal', retention: '30_days', deletionPolicy: 'source_cascade',
      policyVersion: 1, allowedConsumerFeatureIds: ['unified-memory'], provenance,
    },
    records: [{ sourceIndex: 0, sourceRecordId: 'route-news-1', observedAt, evidenceReferences: ['evidence:route-news-1'], provenance, payload: { title: 'Route event' } }],
  };
  const runResponse = await fetch(`${base}/api/data-packets/runs`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-gods-eye-actor-id': 'route-operator' }, body: JSON.stringify(runBody),
  });
  assert.equal(runResponse.status, 201);
  const runResult = await runResponse.json() as any;
  assert.equal(runResult.run.status, 'completed');
  assert.equal(runResult.packets[0].payload.label, 'Route event');
  assert.deepEqual(delivered, [runResult.packets[0].id]);
  assert.equal(runResult.packets[0].destinationBindings[0].deliveryStatus, 'delivered');

  const packetResponse = await fetch(`${base}/api/data-packets/instances/${encodeURIComponent(runResult.packets[0].id)}`);
  assert.equal(packetResponse.status, 200);
  const packetResult = await packetResponse.json() as any;
  assert.ok(packetResult.lineage[0].edges.some((edge: any) => edge.kind === 'bound_to'));
  assert.ok(packetResult.lineage[0].edges.some((edge: any) => edge.kind === 'delivered_to'));

  const deliveryResponse = await fetch(`${base}/api/data-packets/deliveries?runId=${encodeURIComponent(runResult.run.id)}`);
  assert.equal(deliveryResponse.status, 200);
  const deliveryResult = await deliveryResponse.json() as any;
  assert.equal(deliveryResult.records[0].status, 'delivered');
  assert.equal(deliveryResult.records[0].receipt_id, `route:${runResult.packets[0].id}`);

  const replayResponse = await fetch(`${base}/api/data-packets/runs`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-gods-eye-actor-id': 'route-operator' }, body: JSON.stringify(runBody),
  });
  assert.equal(replayResponse.status, 201);
  assert.equal((await replayResponse.json() as any).replayed, true);
} finally {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  store.close();
}

console.log('Governed data-packet route tests passed.');
