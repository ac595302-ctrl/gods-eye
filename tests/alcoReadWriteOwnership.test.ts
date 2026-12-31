import assert from 'node:assert/strict';
import {
  getLevel2Snapshot,
  getMarketAnalysis,
  getMarketFlow,
  getQuote,
  type Quote,
} from '../src/features/stock-desk/ui/lib/api';
import { persistAlcoWorkspacePacket } from '../src/features/stock-desk/ui/lib/marketIntelligence';

const originalFetch = globalThis.fetch;
const calls: Array<{ url: string; method: string; signal?: AbortSignal; body?: string }> = [];
let observationCreated = true;
let packetCreated = true;
let stallCanonical = false;
let heldInstrumentResolve: ((response: Response) => void) | null = null;

const quote: Quote = {
  c: 42,
  d: 1,
  dp: 2.44,
  h: 43,
  l: 40,
  o: 41,
  pc: 41,
  v: 1_000,
  provider: 'nasdaq-last-sale',
  sourceQuality: 'live',
  receivedAt: Date.parse('2026-09-12T12:00:00.000Z'),
  caveat: 'Real-time last sale.',
};

const settle = async () => {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
};

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method || 'GET';
  calls.push({ url, method, signal: init?.signal || undefined, body: typeof init?.body === 'string' ? init.body : undefined });
  if (url.includes('symbol=CANCEL')) {
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    });
  }
  if (url.includes('/api/alco/market/quote?')) return Response.json(quote);
  if (stallCanonical && url.endsWith('/api/alco/market/instruments')) {
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    });
  }
  if (url.includes('/api/flow?')) return Response.json({
    symbol: 'READX',
    generatedAt: Date.parse('2026-09-12T12:00:00.000Z'),
    sourceQuality: 'estimated',
    sourceSummary: 'fixture flow',
    exactInstitutionalTapeAvailable: false,
    days: [],
    alertCandidates: [],
    diagnostics: { caveat: 'Estimated fixture.', modelVersion: 'fixture-v1' },
  });
  if (url.includes('/api/analysis?')) return Response.json({
    symbol: 'READX',
    generatedAt: Date.parse('2026-09-12T12:00:00.000Z'),
    sourceQuality: 'delayed',
    sourceSummary: 'fixture analysis',
    // A complete, empty snapshot: since 7 Dec the client refuses a reply without these parts.
    analystRatings: { buckets: [] },
    priceTargets: {},
    institutionalHoldings: {},
    fundamentals: [],
    analystActions: [],
    diagnostics: { caveat: 'Delayed fixture.', modelVersion: 'fixture-v1', modulesLoaded: [] },
  });
  if (url.includes('/api/alco/level2?')) return Response.json({
    symbol: 'READX',
    generatedAt: Date.parse('2026-09-12T12:00:00.000Z'),
    provider: 'fixture depth',
    sourceQuality: 'estimated',
    bids: [],
    asks: [],
    caveat: 'Estimated fixture.',
  });
  if (url.endsWith('/api/alco/market/instruments')) {
    const requested = JSON.parse(String(init?.body || '{}'));
    const symbol = String(requested.symbol || 'READX').toUpperCase();
    if (symbol === 'FAILX') return Response.json({ error: 'Fixture instrument failure.' }, { status: 500 });
    if (symbol === 'WAITX') {
      return new Promise<Response>((resolve) => {
        heldInstrumentResolve = resolve;
      });
    }
    return Response.json({ instrument: {
      id: `instrument-${symbol.toLowerCase()}`,
      canonicalKey: `equity:XXXX:${symbol}:USD`,
      symbol,
      normalizedSymbol: symbol,
      exchange: '',
      mic: 'XXXX',
      assetClass: 'equity',
      currency: 'USD',
      identifiers: {},
      aliases: [],
      listingStatus: 'unknown',
      createdAt: '2026-09-12T12:00:00.000Z',
      updatedAt: '2026-09-12T12:00:00.000Z',
    } }, { status: 201 });
  }
  if (url.endsWith('/api/alco/market/observations/batch')) {
    const body = JSON.parse(String(init?.body || '{}'));
    return Response.json({
      results: body.observations.map((observation: any) => ({
        observation: {
          id: `observation-${observation.instrumentId.replace('instrument-', '')}-${observation.kind}`,
          instrumentId: observation.instrumentId,
          kind: observation.kind,
          observedAt: observation.observedAt,
          receivedAt: observation.observedAt,
          provider: observation.provider,
          sourceQuality: observation.sourceQuality,
          schemaVersion: 'alco-market/v1',
          contentHash: 'fixture',
          idempotencyKey: `fixture-${observation.kind}`,
          provenance: observation.provenance,
          sensitivity: observation.sensitivity,
          value: observation.value,
          createdAt: observation.observedAt,
        },
        created: true,
        marketRevision: 5,
      })),
      created: body.observations.length,
    }, { status: 201 });
  }
  if (url.endsWith('/api/alco/market/observations')) {
    const body = JSON.parse(String(init?.body || '{}'));
    return Response.json({
      observation: {
        id: 'observation-readx',
        instrumentId: 'instrument-readx',
        kind: body.kind,
        observedAt: body.observedAt,
        receivedAt: body.observedAt,
        provider: body.provider,
        sourceQuality: body.sourceQuality,
        schemaVersion: 'alco-market/v1',
        contentHash: 'fixture',
        idempotencyKey: 'fixture',
        provenance: body.provenance,
        sensitivity: body.sensitivity,
        value: body.value,
        createdAt: body.observedAt,
      },
      created: observationCreated,
      marketRevision: 4,
    }, { status: observationCreated ? 201 : 200 });
  }
  if (url.endsWith('/api/alco/market/source-health')) return Response.json({ record: { id: 'health-readx' } }, { status: 201 });
  if (url.endsWith('/api/alco/market/packets')) {
    return Response.json({
      packet: { id: 'packet-readx', revision: 2 },
      created: packetCreated,
    }, { status: packetCreated ? 201 : 200 });
  }
  if (url.endsWith('/api/neural-context/alco-market')) {
    return Response.json({ packet: {
      id: 'context-readx',
      graphRevision: 8,
      marketRevision: 4,
      selectedNodes: [],
      selectedEdges: [],
      evidenceRefs: ['observation-readx'],
      observedEstimatedBreakdown: { delayed: 1 },
      omissions: [],
    } });
  }
  return Response.json({ error: `Unexpected request: ${url}` }, { status: 404 });
}) as typeof fetch;

try {
  await Promise.all([
    getQuote('READX'),
    getMarketFlow('READX', 31, 'fast'),
    getMarketAnalysis('READX'),
    getLevel2Snapshot('READX', 7),
  ]);
  assert.equal(calls.length, 4);
  assert.ok(calls.every((call) => call.method === 'GET'), 'ordinary ALCO reads are mutation-free');
  assert.ok(calls.every((call) => !/market\/(instruments|observations|packets|source-health)/.test(call.url)));

  const controller = new AbortController();
  const canceled = getQuote('CANCEL', controller.signal);
  await Promise.resolve();
  const canceledCall = calls.find((call) => call.url.includes('symbol=CANCEL'));
  assert.equal(canceledCall?.signal, controller.signal, 'the route owner signal reaches quote transport');
  controller.abort(new DOMException('Route closed.', 'AbortError'));
  await assert.rejects(canceled, (error: any) => error?.name === 'AbortError');

  calls.length = 0;
  const first = await persistAlcoWorkspacePacket({
    kind: 'dashboard-sweep',
    title: 'Explicit fixture admission',
    symbols: ['READX'],
    payload: { fixture: true },
    quotes: { READX: quote },
  });
  assert.deepEqual(first.createdObservationIds, ['observation-readx']);
  assert.deepEqual(first.reusedObservationIds, []);
  assert.equal(first.marketPacketCreated, true);
  assert.ok(calls.some((call) => call.url.endsWith('/api/alco/market/observations') && call.method === 'POST'));

  observationCreated = false;
  packetCreated = false;
  const repeated = await persistAlcoWorkspacePacket({
    kind: 'dashboard-sweep',
    title: 'Explicit fixture admission',
    symbols: ['READX'],
    payload: { fixture: true },
    quotes: { READX: quote },
  });
  assert.deepEqual(repeated.createdObservationIds, []);
  assert.deepEqual(repeated.reusedObservationIds, ['observation-readx']);
  assert.equal(repeated.marketPacketCreated, false);

  observationCreated = true;
  packetCreated = true;
  const flow = await getMarketFlow('READX', 31, 'fast');
  calls.length = 0;
  const batched = await persistAlcoWorkspacePacket({
    kind: 'automation-dataset',
    title: 'Batched explicit admission',
    symbols: ['READX'],
    payload: { fixture: 'batch' },
    quotes: { READX: quote },
    flowSnapshots: { READX: flow },
  });
  assert.deepEqual(
    batched.createdObservationIds,
    ['observation-readx-quote', 'observation-readx-market-flow'],
  );
  assert.equal(
    calls.filter((call) => call.url.endsWith('/api/alco/market/observations/batch')).length,
    1,
    'multi-observation explicit admission uses one transactional batch',
  );
  assert.equal(
    calls.filter((call) => call.url.endsWith('/api/alco/market/observations')).length,
    0,
  );

  calls.length = 0;
  await persistAlcoWorkspacePacket({
    kind: 'dashboard-sweep',
    title: 'Multi-symbol workspace admission',
    symbols: ['READX', 'OTHERX'],
    payload: { fixture: 'multi-symbol' },
    quotes: { READX: quote, OTHERX: { ...quote, c: 43 } },
  });
  const packetCall = calls.find((call) => call.url.endsWith('/api/alco/market/packets'));
  assert.equal(JSON.parse(packetCall?.body || '{}').instrumentId, null, 'multi-symbol evidence produces a workspace-scoped packet');
  const contextCall = calls.find((call) => call.url.endsWith('/api/neural-context/alco-market'));
  assert.deepEqual(
    JSON.parse(contextCall?.body || '{}').selection.instrumentIds.sort(),
    ['instrument-otherx', 'instrument-readx'],
    'multi-symbol context includes every admitted instrument',
  );

  calls.length = 0;
  await persistAlcoWorkspacePacket({
    kind: 'terminal-sweep',
    title: 'Workspace sweep without loaded observations',
    symbols: ['READX', 'OTHERX'],
    payload: { fixture: 'empty-workspace' },
  });
  assert.equal(
    calls.filter((call) => call.url.endsWith('/api/alco/market/instruments')).length,
    0,
    'an empty workspace sweep does not manufacture a primary instrument',
  );
  const emptyPacketCall = calls.find((call) => call.url.endsWith('/api/alco/market/packets'));
  assert.equal(JSON.parse(emptyPacketCall?.body || '{}').instrumentId, null);

  let failedSweepSettled = false;
  const failedSweep = persistAlcoWorkspacePacket({
    kind: 'dashboard-sweep',
    title: 'Failed concurrent admission',
    symbols: ['READX', 'FAILX', 'WAITX'],
    payload: { fixture: 'failure-ownership' },
    quotes: { READX: quote, FAILX: quote, WAITX: quote },
  }).then((result) => {
    failedSweepSettled = true;
    return result;
  });
  await settle();
  assert.ok(heldInstrumentResolve, 'a sibling canonical request is active when another worker fails');
  assert.equal(failedSweepSettled, false, 'admission does not return while a started sibling request remains unowned');
  heldInstrumentResolve(Response.json({ instrument: {
    id: 'instrument-waitx', canonicalKey: 'equity:XXXX:WAITX:USD', symbol: 'WAITX', normalizedSymbol: 'WAITX',
    exchange: '', mic: 'XXXX', assetClass: 'equity', currency: 'USD', identifiers: {}, aliases: [], listingStatus: 'unknown',
    createdAt: '2026-09-12T12:00:00.000Z', updatedAt: '2026-09-12T12:00:00.000Z',
  } }, { status: 201 }));
  heldInstrumentResolve = null;
  const failedSweepResult = await failedSweep;
  assert.match(failedSweepResult.warnings.join(' '), /Fixture instrument failure/);

  stallCanonical = true;
  const admissionController = new AbortController();
  const cancelledAdmission = persistAlcoWorkspacePacket({
    kind: 'terminal-sweep',
    title: 'Cancelled explicit admission',
    symbols: ['READX'],
    payload: { fixture: true },
    quotes: { READX: quote },
    signal: admissionController.signal,
  });
  await Promise.resolve();
  const pendingCanonical = calls.filter((call) => call.url.endsWith('/api/alco/market/instruments')).at(-1);
  assert.ok(
    pendingCanonical?.signal && pendingCanonical.signal !== admissionController.signal,
    'canonical deadline composes an owned transport controller',
  );
  admissionController.abort(new DOMException('Route closed.', 'AbortError'));
  await assert.rejects(cancelledAdmission, (error: any) => error?.name === 'AbortError');
  assert.equal(pendingCanonical?.signal?.aborted, true, 'route cancellation reaches the canonical mutation transport');
} finally {
  globalThis.fetch = originalFetch;
}

console.log('ALCO read/write ownership, cancellation and admission receipt contracts passed.');
