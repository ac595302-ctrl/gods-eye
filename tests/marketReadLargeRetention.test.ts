import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Gap 7 (18 Dec 2026): Stock Desk reads over 250 KB were dropped without a word. They are kept complete now, up to
// 4 MiB, as a multipart original under the read's Memory source; calendars and peer tables are kept through the same
// market-read owner. Real Memory and market stores in a temp folder.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-market-large-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'memory') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { AlcoMarketStore } = await import('../src/features/stock-desk/server/market/store');
const { retainMarketReadEvidence, readCanonicalMarketPacket, LARGE_MARKET_PACKET } = await import('../src/features/stock-desk/server/market/workspaceMemory');
const { MARKET_READ_ENDPOINT, MARKET_READ_INLINE_BYTES, MARKET_READ_MAX_BYTES } = await import('../src/features/stock-desk/shared/retentionScope');
type Memory = InstanceType<typeof IntelRuntimeStore>;
const memoryPath = path.join(root, 'workspace.sqlite');
let memory: Memory = new IntelRuntimeStore(memoryPath);
const market = new AlcoMarketStore(path.join(root, 'market.sqlite'));
const db = (store: Memory) => (store as unknown as { db: { prepare(sql: string): { get(...args: unknown[]): any; all(...args: unknown[]): any[] } } }).db;
const payloadRows = (sourceId: string) => db(memory).prepare('SELECT namespace, byte_size FROM intel_world_memory_payloads WHERE source_id = ? ORDER BY namespace').all(sourceId);
const snapshotOf = (sourceId: string) => memory.listWorldMemoryObjects({ provenance: { sourceId }, limit: 20, includeRelations: false, includeTotal: false, policyProfile: 'operator-catalog' } as never).objects.find((item) => item.subtype === 'market_workspace_snapshot')!;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

// Ten years of minute-like bars: about 1.3 MB of provider JSON.
const chart = (offset: number) => {
  const n = 24_000, t = Array.from({ length: n }, (_, index) => 1_700_000_000 + index * 60), c = t.map((_, index) => Math.round((100 + offset + Math.sin(index / 50) * 5) * 100) / 100);
  return { s: 'ok', t, c, o: c.map((value) => value - 0.1), h: c.map((value) => value + 0.4), l: c.map((value) => value - 0.4), v: c.map((_, index) => 1000 + index) };
};

try {
  // 1. The scope: watched earnings and peer tables are market reads; other paths under them are not.
  for (const endpoint of ['/calendar/earnings', '/calendar/ipo', '/calendar/earnings/watched?symbols=AAPL,MSFT', '/stock-desk/peers/MSFT', '/stock-desk/peers/BRK.B?with=AAPL,GOOGL', '/stock-desk/peers/^GSPC'])
    assert.ok(MARKET_READ_ENDPOINT.test(endpoint), endpoint);
  for (const endpoint of ['/stock-desk/peers/', '/stock-desk/peers/MSFT/extra', '/stock-desk/peers/msft', '/calendar/earnings/other', '/stock-desk/lists'])
    assert.ok(!MARKET_READ_ENDPOINT.test(endpoint), endpoint);

  // 2. A large read is kept complete under its source and reads back whole, also after a restart.
  const big = chart(0);
  assert.ok(bytes(big) > MARKET_READ_INLINE_BYTES && bytes(big) < MARKET_READ_MAX_BYTES, `${bytes(big)} bytes`);
  const kept = retainMarketReadEvidence({ endpoint: '/chart?symbol=ACME&range=10y', data: big }, market, memory);
  const packetId = kept.sourceId.slice('market-source:'.length);
  assert.deepEqual(readCanonicalMarketPacket(packetId, market, memory).payload, big, 'the complete response');
  const reference = market.getPacket(packetId).payload as Record<string, unknown>;
  assert.equal(reference.schema, 'gods-eye.market-read-reference/v1', 'the market packet holds a reference, not a second copy');
  assert.equal(reference.bytes, bytes(big));
  const source = db(memory).prepare('SELECT byte_size FROM intel_world_memory_sources WHERE id = ?').get(kept.sourceId);
  assert.ok(source.byte_size < 40_000, `the source text is the readable view (${source.byte_size} bytes)`);
  const snapshot = snapshotOf(kept.sourceId);
  assert.equal(snapshot.metadata.payloadNamespace, LARGE_MARKET_PACKET, 'Unified Files offers the complete response for download');
  assert.match(String((snapshot.metadata.marketSnapshot as any).note), /complete provider response \(1\.\d MiB\) is retained in this record's canonical source as a multipart original/);
  assert.deepEqual(snapshot.metadata.symbols, ['ACME']);
  memory.close(); memory = new IntelRuntimeStore(memoryPath);
  assert.deepEqual(readCanonicalMarketPacket(packetId, market, memory).payload, big, 'after a restart');
  assert.deepEqual((memory.readLargeMemoryPayload(kept.sourceId, LARGE_MARKET_PACKET) as any).payload, big);

  // 3. The same read again is the same source; nothing is stored twice.
  const before = payloadRows(kept.sourceId).length;
  assert.equal(retainMarketReadEvidence({ endpoint: '/chart?symbol=ACME&range=10y', data: big }, market, memory).sourceId, kept.sourceId);
  assert.equal(payloadRows(kept.sourceId).length, before);

  // 4. Over 4 MiB the owner refuses the read whole; nothing is cut.
  const huge = { s: 'ok', rows: Array.from({ length: 3000 }, (_, index) => ({ id: index, text: 'x'.repeat(1500) })) };
  assert.ok(bytes(huge) > MARKET_READ_MAX_BYTES);
  assert.throws(() => retainMarketReadEvidence({ endpoint: '/news', data: huge }, market, memory), (error: any) => error.statusCode === 413);

  // 5. When canonical payloads are past 60% of their bound, a large read keeps its readable view and names what it left out.
  const full = Object.assign(Object.create(memory), { memoryPayloadBytes: () => 200 * 1024 * 1024 }) as Memory;
  const later = chart(7);
  const summary = retainMarketReadEvidence({ endpoint: '/chart?symbol=ACME&range=10y', data: later }, market, full);
  assert.deepEqual(payloadRows(summary.sourceId), [], 'no partial original');
  assert.match(String((snapshotOf(summary.sourceId).metadata.marketSnapshot as any).note), /^Left out: the complete provider response \(1\.\d MiB\)\. Unified Memory's original storage was near its bound/);
  assert.throws(() => readCanonicalMarketPacket(summary.sourceId.slice('market-source:'.length), market, memory), (error: any) => error.statusCode === 404 && /was not kept/.test(error.message));

  // 6. Small reads are kept as before: one inline payload, the response itself as the source text.
  const calendar = Array.from({ length: 30 }, (_, index) => ({ symbol: 'S' + index, name: 'Company ' + index, date: 'Jan 5, 2027', isoDate: '2027-01-05', epsEst: '1.20', source: 'Fixture calendar', retrievedAt: '2026-12-18T09:00:00Z', isFallback: false }));
  const small = retainMarketReadEvidence({ endpoint: '/calendar/earnings', data: calendar }, market, memory);
  assert.deepEqual(payloadRows(small.sourceId).map((row) => row.namespace), ['market-packet']);
  assert.deepEqual(readCanonicalMarketPacket(small.sourceId.slice('market-source:'.length), market, memory).payload, calendar);
  assert.equal(snapshotOf(small.sourceId).displayLabel, 'Market calendar · S0, S1, S2, S3, S4, S5, S6, S7', 'the first eight companies are linked');

  // 7. A peer table: the company first, then its peers from the rows, under one label.
  const peers = { symbol: 'MSFT', related: ['AAPL', 'GOOGL'], added: ['ORCL'], rows: [{ symbol: 'MSFT', name: 'Microsoft', price: 480.1, currency: 'USD' }, { symbol: 'AAPL', name: 'Apple', price: 250.2, currency: 'USD' }, { symbol: 'GOOGL', price: 190.3, currency: 'USD' }, { symbol: 'ORCL', price: 170.4, currency: 'USD' }], missing: [], profile: null, source: 'Fixture quotes', retrievedAt: '2026-12-18T09:00:00Z' };
  const peerRead = retainMarketReadEvidence({ endpoint: '/stock-desk/peers/MSFT?with=ORCL', data: peers }, market, memory);
  assert.equal(snapshotOf(peerRead.sourceId).displayLabel, 'Peer quotes · MSFT, AAPL, GOOGL, ORCL');
  assert.deepEqual(peerRead.instruments.map((item) => item.symbol).sort(), ['AAPL', 'GOOGL', 'MSFT', 'ORCL']);
  console.log('Market reads: large reads kept complete and read back after restart; over-bound and near-full cases named; calendars and peers retained.');
} finally {
  memory.close();
  fs.rmSync(root, { recursive: true, force: true });
}
