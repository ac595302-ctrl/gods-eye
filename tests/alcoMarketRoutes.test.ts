import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express, { type RequestHandler } from 'express';
import { registerAlcoMarketRoutes } from '../src/features/stock-desk/server/market/routes';
import { AlcoMarketStore } from '../src/features/stock-desk/server/market/store';
import { registerNeuralContextRoutes } from '../src/features/neural-map/server/context/neuralContextRoutes';
import { NeuralContextService } from '../src/features/neural-map/server/context/neuralContextService';
import type { NeuralContextAuthorization } from '../src/types/neuralContext';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-alco-routes-'));
process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(tempDir,'world-memory');
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const memory=new IntelRuntimeStore(path.join(tempDir,'memory.sqlite'));
const store = new AlcoMarketStore(path.join(tempDir, 'routes.sqlite'));
const app = express();
app.use(express.json());
const permit: RequestHandler = (_req, _res, next) => next();
const authorization: NeuralContextAuthorization = {
  authorizationId: 'route-authorization', actorId: 'route-operator', workspaceId: 'route-workspace', sessionId: 'route-session',
  allowedViews: ['knowledge'], allowedFeatureIds: ['alco-market'], allowedInstrumentIds: [], allowAllInstruments: true,
  maxSensitivity: 'internal', maxNodes: 20, maxEdges: 30, maxTokenBudget: 8_000, includeRawSamples: false,
  issuedAt: '2026-07-21T00:00:00.000Z', expiresAt: '2099-07-21T00:00:00.000Z', provenance: { policy: 'route-test' },
};
registerAlcoMarketRoutes(app, { requireLocalMutation: permit, requireSensitiveRead: permit, store,memory });
registerNeuralContextRoutes(app, { requireSensitiveRead: permit, service: new NeuralContextService(store), resolveAuthorization: () => authorization });
const server = http.createServer(app);
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
assert.ok(address && typeof address === 'object');
const base = `http://127.0.0.1:${address.port}`;

try {
  const postPacket = (body: unknown) => fetch(`${base}/api/alco/market/packets`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const reserved = 'alco_source_' + 'a'.repeat(64);
  const application = { id: 'desk-note-1', kind: 'snapshot', payload: { c: [100] } };
  for (const overrides of [
    { id: reserved, kind: 'stock-desk-source-response' }, { id: reserved }, { id: ' ' + reserved + ' ' },
    { kind: 'Stock Desk Source Response' }, { provenance: { basis: 'application_provider_response' } },
    { provenance: { basis: 'retained_provider_response' } },
  ]) {
    assert.equal((await postPacket({ ...application, ...overrides })).status, 400);
  }
  assert.equal((await fetch(`${base}/api/alco/market/packets/${reserved}`)).status, 404);
  assert.equal((await postPacket(application)).status, 201);
  assert.equal((await postPacket(application)).status, 200);
  const ordinary = await fetch(`${base}/api/alco/market/packets/${application.id}`);
  assert.equal(ordinary.status, 200);
  assert.deepEqual((await ordinary.json()).packet.payload, application.payload);
  assert.equal(memory.marketSource('market-source:' + application.id), null, 'a generic GET cannot promote a packet to provider evidence');
  const attachment = await fetch(`${base}/api/alco/market/workspace-memory`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Note', view: 'asset', symbols: ['ABC'], snapshot: { marketPacketId: application.id } }),
  });
  assert.equal(attachment.status, 400, 'a workspace cannot present an application packet as its original evidence');
  // A generic packet predating this boundary can have an ordinary ID but
  // still assert provider provenance. Neither GET nor deduplication may bless it.
  (store as any).db.prepare('UPDATE alco_market_packets SET provenance_json=? WHERE id=?')
    .run(JSON.stringify({ basis: 'application_provider_response' }), application.id);
  assert.equal((await fetch(`${base}/api/alco/market/packets/${application.id}`)).status, 409);
  assert.equal((await postPacket(application)).status, 409);
  assert.equal(memory.marketSource('market-source:' + application.id), null);

  const retain = (endpoint: string, c: number) => fetch(`${base}/api/alco/market/retain-read`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint, data: { symbol: 'ABC', c } }),
  });
  const endpoint = '/alco/market/quote?symbol=ABC';
  const kept = await (await retain(endpoint, 100)).json();
  const providerId = kept.sourceId.slice('market-source:'.length);
  assert.equal((await postPacket({ ...application, id: providerId, payload: { c: [14] } })).status, 400);
  assert.equal((await (await retain(endpoint, 100)).json()).sourceId, kept.sourceId);
  assert.notEqual((await (await retain(endpoint, 14)).json()).sourceId, kept.sourceId);
  assert.equal((await retain('/alco/market/quote?symbol=DEF', 100)).status, 422);
  const receipt = await (await fetch(`${base}/api/alco/market/packets/${providerId}`)).json();
  assert.equal(receipt.packet.payload.c, 100);
  assert.equal(receipt.packet.provenance.endpoint, endpoint);

  const scopeResponse = await fetch(`${base}/api/neural-context/scope`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ request: { view: 'knowledge', featureIds: ['alco-market', 'outside-scope'], tokenBudget: 99_999, maxNodes: 999 } }),
  });
  assert.equal(scopeResponse.status, 200);
  const scope = (await scopeResponse.json() as any).scope;
  assert.equal(scope.workspaceId, 'route-workspace');
  assert.deepEqual(scope.featureIds, ['alco-market']);
  assert.equal(scope.tokenBudget, 8_000);
  assert.equal(scope.maxNodes, 20);

  const instrumentResponse = await fetch(`${base}/api/alco/market/instruments`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ symbol: 'RTE', mic: 'XNAS', exchange: 'Nasdaq', assetClass: 'equity', currency: 'USD', name: 'Route Test Equity' }),
  });
  assert.equal(instrumentResponse.status, 201);
  const instrument = (await instrumentResponse.json() as any).instrument;
  assert.equal(instrument.canonicalKey, 'equity:XNAS:RTE:USD');

  const batchBody = {
    observations: [
      { instrumentId: instrument.id, kind: 'quote-bid', observedAt: '2026-07-21T15:00:00.000Z', provider: 'route-feed', sourceQuality: 'observed', value: { price: 12.4 } },
      { instrumentId: instrument.id, kind: 'quote-ask', observedAt: '2026-07-21T15:00:00.000Z', provider: 'route-feed', sourceQuality: 'observed', value: { price: 12.6 } },
    ],
  };
  const batchResponse = await fetch(`${base}/api/alco/market/observations/batch`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(batchBody),
  });
  assert.equal(batchResponse.status, 201);
  const firstBatch = await batchResponse.json() as any;
  assert.equal(firstBatch.created, 2);
  assert.deepEqual(firstBatch.results.map((result: any) => result.created), [true, true]);

  const repeatedBatchResponse = await fetch(`${base}/api/alco/market/observations/batch`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(batchBody),
  });
  assert.equal(repeatedBatchResponse.status, 200);
  const repeatedBatch = await repeatedBatchResponse.json() as any;
  assert.equal(repeatedBatch.created, 0);
  assert.deepEqual(repeatedBatch.results.map((result: any) => result.created), [false, false]);

  const rejectedBatchResponse = await fetch(`${base}/api/alco/market/observations/batch`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ observations: [
      { instrumentId: instrument.id, kind: 'must-rollback', observedAt: '2026-07-21T15:00:00.000Z', provider: 'route-feed', sourceQuality: 'observed', value: { price: 1 } },
      { instrumentId: 'missing-instrument', kind: 'invalid', observedAt: '2026-07-21T15:00:00.000Z', provider: 'route-feed', sourceQuality: 'observed', value: { price: 2 } },
    ] }),
  });
  assert.equal(rejectedBatchResponse.status, 404);
  const rolledBack = store.listObservations({ instrumentId: instrument.id, kind: 'must-rollback' });
  assert.equal(rolledBack.observations.length, 0, 'a rejected batch leaves no partial observation behind');

  const observationResponse = await fetch(`${base}/api/alco/market/observations`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ instrumentId: instrument.id, kind: 'quote', observedAt: '2026-07-21T15:00:00.000Z', provider: 'route-feed', sourceQuality: 'observed', value: { price: 12.5 } }),
  });
  assert.equal(observationResponse.status, 201);

  const contextResponse = await fetch(`${base}/api/neural-context/alco-market`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workspaceId: 'route-workspace', view: 'knowledge', selection: { instrumentIds: [instrument.id] }, tokenBudget: 8_000 }),
  });
  assert.equal(contextResponse.status, 200);
  const context = await contextResponse.json() as any;
  assert.equal(context.packet.selectedNodes.length, 4);
  assert.equal(context.packet.selectedEdges.length, 3);
  assert.deepEqual(
    context.packet.selectedNodes.filter((node: any) => node.kind.startsWith('market-')).map((node: any) => node.data.kind).sort(),
    ['quote', 'quote-ask', 'quote-bid'],
  );

  const deniedResponse = await fetch(`${base}/api/neural-context/query`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workspaceId: 'wrong-workspace', view: 'knowledge', selection: { instrumentIds: [instrument.id] }, tokenBudget: 8_000 }),
  });
  assert.equal(deniedResponse.status, 403);
} finally {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  store.close();memory.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
}
console.log('ALCO market and Neural Context route tests passed');
