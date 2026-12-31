import assert from 'node:assert/strict';
import {
  buildAlcoNeuralContextRequest,
  canonicalSourceDisclosure,
  inferAlcoMic,
  normalizeAlcoSourceQuality,
  syncCanonicalAlcoPacket,
} from '../src/features/stock-desk/ui/lib/canonicalMarket';

assert.equal(inferAlcoMic('NASDAQ', 'CANX'), 'XNAS');
assert.equal(inferAlcoMic('NYSE', 'CANX'), 'XNYS');
assert.equal(normalizeAlcoSourceQuality('paid-entitlement'), 'entitlement-required');
assert.equal(normalizeAlcoSourceQuality('partial'), 'delayed');
assert.match(canonicalSourceDisclosure('estimated'), /not an exchange-reported value/i);

const request = buildAlcoNeuralContextRequest({
  instrumentIds: ['instrument-1', 'instrument-1'],
  packetIds: ['packet-1'],
  query: 'Replay the evidence',
  tokenBudget: 99_999,
});
assert.deepEqual(request.selection?.instrumentIds, ['instrument-1']);
assert.equal(request.tokenBudget, 8_000);
assert.equal(request.includeRawSamples, false);

const originalFetch = globalThis.fetch;
const calls: Array<{ path: string; body: any }> = [];
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const path = String(input);
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  calls.push({ path, body });
  if (path.endsWith('/alco/market/instruments')) {
    return Response.json({ instrument: {
      id: 'instrument-canx', canonicalKey: 'equity:XNAS:CANX:USD', symbol: 'CANX', normalizedSymbol: 'CANX',
      exchange: 'NASDAQ', mic: 'XNAS', assetClass: 'equity', currency: 'USD', identifiers: {}, aliases: [],
      listingStatus: 'active', createdAt: '2026-07-21T00:00:00.000Z', updatedAt: '2026-07-21T00:00:00.000Z',
    } }, { status: 201 });
  }
  if (path.endsWith('/alco/market/observations')) {
    return Response.json({ observation: {
      id: 'observation-canx', instrumentId: 'instrument-canx', kind: body.kind, observedAt: body.observedAt,
      receivedAt: body.observedAt, provider: body.provider, sourceQuality: body.sourceQuality,
      schemaVersion: 'alco-market/v1', contentHash: 'hash', idempotencyKey: 'idempotency', provenance: body.provenance,
      sensitivity: body.sensitivity, value: body.value, createdAt: body.observedAt,
    }, created: true, marketRevision: 7 }, { status: 201 });
  }
  if (path.endsWith('/alco/market/source-health')) return Response.json({ record: { id: 'health-canx' } }, { status: 201 });
  if (path.endsWith('/alco/market/packets')) {
    return Response.json({ packet: {
      id: 'market-packet-canx', revision: 3, sourceObservationIds: body.sourceObservationIds,
      sourceQualityBreakdown: body.sourceQualityBreakdown,
    }, created: true }, { status: 201 });
  }
  if (path.endsWith('/neural-context/alco-market')) {
    return Response.json({ packet: {
      id: 'context-packet-canx', graphRevision: 11, marketRevision: 7, selectedNodes: [], selectedEdges: [],
      evidenceRefs: ['observation-canx'], observedEstimatedBreakdown: { delayed: 1 }, omissions: [],
    } });
  }
  return Response.json({ error: `Unexpected request: ${path}` }, { status: 404 });
}) as typeof fetch;

try {
  const refs = await syncCanonicalAlcoPacket({
    kind: 'quote-snapshot',
    symbol: 'canx',
    observations: [{
      symbol: 'CANX', exchange: 'NASDAQ', kind: 'quote', provider: 'public-chart', sourceQuality: 'delayed',
      observedAt: '2026-07-21T15:00:00.000Z', value: { price: 42 }, caveat: 'Delayed public quote.',
    }],
    payload: { price: 42 },
    requestContext: true,
    contextQuery: 'CANX quote evidence',
  });
  assert.equal(refs.instrumentId, 'instrument-canx');
  assert.deepEqual(refs.observationIds, ['observation-canx']);
  assert.equal(refs.marketPacketId, 'market-packet-canx');
  assert.equal(refs.contextPacketId, 'context-packet-canx');
  assert.deepEqual(refs.qualityBreakdown, { delayed: 1 });
  assert.equal(refs.warnings.length, 0);

  const observationCall = calls.find((call) => call.path.endsWith('/alco/market/observations'));
  assert.equal(observationCall?.body.sourceQuality, 'delayed');
  assert.match(observationCall?.body.provenance.sourceDisclosure, /^DELAYED:/);
  const healthCall=calls.find(call=>call.path.endsWith('/alco/market/source-health'));
  assert.equal(healthCall?.body.status,'healthy','provider delay alone is not stale cache health');
  assert.equal(healthCall?.body.sourceQuality,'delayed');
  const packetCall = calls.find((call) => call.path.endsWith('/alco/market/packets'));
  assert.deepEqual(packetCall?.body.sourceObservationIds, ['observation-canx']);
  const contextCall = calls.find((call) => call.path.endsWith('/neural-context/alco-market'));
  assert.deepEqual(contextCall?.body.selection.packetIds, ['market-packet-canx']);
} finally {
  globalThis.fetch = originalFetch;
}

globalThis.fetch = (async () => { throw new Error('canonical service offline'); }) as typeof fetch;
try {
  const degraded = await syncCanonicalAlcoPacket({ kind: 'offline-test', symbol: 'OFFX', payload: { legacy: true } });
  assert.equal(degraded.marketPacketId, undefined);
  assert.match(degraded.warnings.join(' '), /legacy result retained/i);
} finally {
  globalThis.fetch = originalFetch;
}

console.log('ALCO canonical client adapter tests passed');
