import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AlcoMarketStore } from '../src/features/stock-desk/server/market/store';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-alco-market-'));
const databasePath = path.join(tempDir, 'market.sqlite');
let store = new AlcoMarketStore(databasePath);

const nyse = store.upsertInstrument({
  id: 'instrument-nyse-abc',
  symbol: 'ABC',
  exchange: 'New York Stock Exchange',
  mic: 'XNYS',
  assetClass: 'equity',
  currency: 'USD',
  name: 'ABC Holdings',
  sector: 'Industrials',
  aliases: [{ alias: 'ABC.N', aliasType: 'provider' }],
});
const nasdaq = store.upsertInstrument({
  id: 'instrument-nasdaq-abc',
  symbol: 'ABC',
  exchange: 'Nasdaq',
  mic: 'XNAS',
  assetClass: 'equity',
  currency: 'USD',
  name: 'ABC Technologies',
});
assert.notEqual(nyse.id, nasdaq.id, 'same-symbol listings on distinct MICs remain distinct');
assert.equal(store.searchInstruments({ query: 'ABC Holdings' }).instruments[0]?.id, nyse.id);

store.upsertProviderMapping({ provider: 'example-feed', providerSymbol: 'ABC.N', providerExchange: 'NYSE', instrumentId: nyse.id });
assert.equal(store.resolveProviderInstrument('example-feed', 'ABC.N', 'NYSE')?.instrumentId, nyse.id);
assert.throws(() => store.upsertProviderMapping({
  provider: 'example-feed',
  providerSymbol: 'ABC.N',
  providerExchange: 'NYSE',
  instrumentId: nasdaq.id,
}), /already belongs/);

const observed = store.appendObservation({
  id: 'quote-observed-1',
  instrumentId: nyse.id,
  kind: 'quote',
  observedAt: '2026-07-21T12:00:00.000Z',
  provider: 'example-feed',
  sourceQuality: 'observed',
  sensitivity: 'internal',
  provenance: { endpoint: '/quotes', requestId: 'request-1' },
  value: { price: 100.25, currency: 'USD' },
});
assert.equal(observed.created, true);
const duplicate = store.appendObservation({
  instrumentId: nyse.id,
  kind: 'quote',
  observedAt: '2026-07-21T12:00:00.000Z',
  provider: 'example-feed',
  sourceQuality: 'observed',
  sensitivity: 'internal',
  provenance: { endpoint: '/quotes', requestId: 'request-1' },
  value: { price: 100.25, currency: 'USD' },
});
assert.equal(duplicate.created, false, 'immutable observation writes are idempotent');
assert.equal(duplicate.observation.id, observed.observation.id);

store.appendObservation({
  instrumentId: nyse.id,
  kind: 'quote',
  observedAt: '2026-07-21T12:01:00.000Z',
  provider: 'derived-model',
  sourceQuality: 'estimated',
  modelVersion: 'market-estimator/v2',
  sensitivity: 'confidential',
  value: { price: 100.5, currency: 'USD' },
});
assert.equal(store.getInstrumentState(nyse.id, 'internal').observations.quote?.sourceQuality, 'observed', 'sensitivity policy hides a confidential latest state');
assert.equal(store.getInstrumentState(nyse.id, 'confidential').observations.quote?.sourceQuality, 'estimated');

const firstPage = store.listObservations({ instrumentId: nyse.id, limit: 1, maxSensitivity: 'restricted' });
assert.equal(firstPage.observations.length, 1);
assert.equal(firstPage.hasMore, true);
assert.ok(firstPage.nextCursor);
const secondPage = store.listObservations({ instrumentId: nyse.id, limit: 1, cursor: firstPage.nextCursor!, maxSensitivity: 'restricted' });
assert.equal(secondPage.observations.length, 1);
assert.notEqual(firstPage.observations[0]?.id, secondPage.observations[0]?.id);

const packet = store.createPacket({
  instrumentId: nyse.id,
  kind: 'market-snapshot',
  sourceObservationIds: [observed.observation.id],
  payload: { headline: 'Canonical packet' },
});
assert.equal(packet.created, true);
assert.equal(store.createPacket({
  instrumentId: nyse.id,
  kind: 'market-snapshot',
  sourceObservationIds: [observed.observation.id],
  payload: { headline: 'Canonical packet' },
}).created, false);

const health = store.upsertSourceHealth({
  provider: 'example-feed',
  instrumentId: nyse.id,
  kind: 'quote',
  status: 'healthy',
  sourceQuality: 'observed',
  lastAttemptAt: '2026-07-21T12:01:01.000Z',
  lastSuccessAt: '2026-07-21T12:01:01.000Z',
  staleAfterMs: 60_000,
  latencyMs: 80,
  consecutiveFailures: 0,
  schemaVersion: 'example/v1',
  detail: { endpoint: '/quotes' },
});
assert.equal(health.status, 'healthy');
assert.equal(store.listSourceHealth({ instrumentId: nyse.id }).records.length, 1);
assert.equal(store.aggregate({ groupBy: 'sector' }).rows.some((row) => row.key === 'Industrials'), true);

assert.throws(() => store.enqueueMemoryReference({
  eventKey: 'raw-quote-1',
  instrumentId: nyse.id,
  kind: 'quote',
  title: 'Raw quote',
  summary: 'Should not leave the feature store.',
  recordRefs: [observed.observation.id],
}), /not eligible/);
assert.equal(store.enqueueMemoryReference({
  eventKey: 'significant-change-1',
  instrumentId: nyse.id,
  kind: 'significant-market-change',
  title: 'Material move',
  summary: 'An explicitly selected material market change.',
  recordRefs: [packet.packet.id],
}).status, 'pending');

const revisionBeforeRestart = store.getMarketRevision();
store.close();
store = new AlcoMarketStore(databasePath);
assert.equal(store.getMarketRevision(), revisionBeforeRestart, 'market revision is durable');
assert.equal(store.getInstrument(nyse.id).canonicalKey, nyse.canonicalKey);
assert.equal(store.getStatus().observations, 2);

store.close();
fs.rmSync(tempDir, { recursive: true, force: true });
console.log('ALCO market store tests passed');
