import assert from 'node:assert/strict';

// Synthetic prices and depth; all network calls are captured locally.
const values = new Map<string, string>();
Object.assign(globalThis, { localStorage: { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => void values.set(k, String(v)), removeItem: (k: string) => void values.delete(k), clear: () => values.clear(), key: () => null, get length() { return values.size; } } });
const posted: any[] = [];
Object.assign(globalThis, { fetch: async (url: string, init?: any) => { if (init?.body) posted.push({ url: String(url), body: String(init.body) }); return new Response(JSON.stringify({ packet: { id: 'p' }, observations: [], instrument: { id: 'i' } }), { status: 200 }); } });
const { buildMarketFlowSnapshot, mergeFinraShortVolume, marketFlowForEvidence, buildMarketFlowIntelSummary } = await import('../src/features/stock-desk/ui/lib/marketFlow');
const { buildOrderFlowMicrostructureSnapshot, buildOrderFlowIntelSummary, orderFlowForEvidence, NO_OBSERVED_DEPTH } = await import('../src/features/stock-desk/ui/lib/orderFlowMicrostructure');
const { buildAlcoAssetPacketData, buildAlcoAssetPacket, buildAlcoAutomationDataset, buildAlcoIntelligencePacket, computeAlcoPulse, persistAlcoAssetPacket } = await import('../src/features/stock-desk/ui/lib/marketIntelligence');

const candles = [
  { timestamp: Date.parse('2026-10-28T00:00:00Z') / 1000, open: 98, high: 101, low: 97, close: 100, volume: 1_000 },
  { timestamp: Date.parse('2026-10-29T00:00:00Z') / 1000, open: 100, high: 103, low: 99, close: 102, volume: 1_500 },
];
let flow = buildMarketFlowSnapshot({ symbol: 'FIXT', candles });
assert.equal(flow.days[0].volumeVsAverage, undefined, 'the first bar has no fabricated prior baseline');
assert.equal(flow.latest?.volumeVsAverage, 1.5);
assert.equal(flow.latest?.volumeBaselineSessions, 1);
assert.ok(Math.abs(flow.latest!.priceChangePct! - 2) < 1e-9);
assert.equal(flow.alertCandidates.length, 0, 'daily bars do not produce participant-flow alerts');
flow = mergeFinraShortVolume(flow, [
  { date: '2026-10-29', symbol: 'OTHER', source: 'FINRA fixture', shortVolume: 999, shortExemptVolume: 0, totalVolume: 1000 },
  { date: '2026-10-29', symbol: 'FIXT', source: 'FINRA fixture', shortVolume: 200, shortExemptVolume: 5, totalVolume: 400 },
  { date: '2026-10-29', symbol: 'FIXT', source: 'Unknown fixture', shortVolume: 1, shortExemptVolume: 0, totalVolume: 400 },
]);
assert.equal(flow.latest?.shortVolumeRatioPct, 50, 'the labelled FINRA ratio uses its own denominator');
assert.equal(flow.latest?.shortVolumeSource, 'FINRA fixture');

// Old snapshots may contain generated claims. Reading them never forwards those values.
const old = { ...flow, days: flow.days.map(day => ({ ...day, institutionalNetVolume: 987654, retailNetVolume: -987654,
  signal: 'institutional-accumulation', confidence: 0.99, rationale: ['unsupported participant inference'] })),
  alertCandidates: [{ type: 'retail-spike', metric: '987654', title: 'unsupported' }] } as any;
old.latest = old.days.at(-1);
const measured = marketFlowForEvidence(old);
assert.equal(JSON.stringify(measured).includes('987654'), false);
assert.equal(measured.alertCandidates.length, 0);
assert.doesNotMatch(buildMarketFlowIntelSummary(old), /inst net|retail net|confidence|987654/i);

const quote = { c: 102, d: 2, dp: 2, h: 103, l: 99, o: 100, pc: 100 } as any;
const empty = buildOrderFlowMicrostructureSnapshot({ symbol: 'FIXT', flow: old, quote });
assert.equal(empty.level2, null, 'daily bars never synthesize a book');
assert.equal(buildOrderFlowIntelSummary(empty), NO_OBSERVED_DEPTH);
const observed = orderFlowForEvidence({ ...empty, level2: {
  symbol: 'FIXT', generatedAt: 1, sourceQuality: 'observed', provider: 'Fixture depth', evidenceBasis: 'provider-depth/v1',
  bestBid: 101, bestAsk: 102, midpoint: 101.5, spread: 1, spreadPct: 0.985,
  totalBidSize: 200, totalAskSize: 100, imbalancePct: 33.333, caveat: 'Observed fixture.',
  levels: [{ level: 1, bidPrice: 101, bidSize: 200, bidValueUsd: 20200, bidPct: 100,
    askPrice: 102, askSize: 100, askValueUsd: 10200, askPct: 50 }],
  noii: { imbalanceSide: 'buy', pairedShares: 987654, imbalanceShares: 987654, indicativePrice: 101 },
} });
assert.equal(observed.level2?.bestBid, 101, 'observed book remains available');
assert.equal('noii' in observed.level2!, false, 'book imbalance is not auction NOII');
assert.deepEqual(Object.keys(observed.level2!.levels[0]).sort(), ['askPrice', 'askSize', 'bidPrice', 'bidSize', 'level']);
assert.match(observed.level2!.caveat, /Displayed-book imbalance is \(bid size − ask size\)/);
assert.match(buildOrderFlowIntelSummary(observed), /Best bid 101\.00/);
assert.doesNotMatch(JSON.stringify(observed), /987654|"noii"/);

const args = { symbol: 'FIXT', quote, profile: { name: 'Fixture', weburl: 'https://example.test' }, news: [], flow: old,
  analysis: null, altData: null, orderFlow: observed, task: 'Fixture' } as any;
const data = buildAlcoAssetPacketData(args);
assert.equal(data.sections.dailyMarketActivity.status, 'ready');
assert.equal(data.sections.level2OrderBook.status, 'ready');
assert.equal(data.sections.level2OrderBook.bestBid, 101);
assert.doesNotMatch(JSON.stringify(data), /987654|"noii"|institutionalNetVolume|retailNetVolume/);
const text = buildAlcoAssetPacket({ ...args, data });
assert.doesNotMatch(text, /987654|"noii"|institutionalNetVolume|retailNetVolume/);

const pulse = computeAlcoPulse({ FIXT: quote }, ['FIXT']);
const dataset = buildAlcoAutomationDataset({ title: 'Fixture', symbols: ['FIXT'], quotes: { FIXT: quote }, pulse,
  flowSnapshots: { FIXT: old }, orderFlowSnapshots: { FIXT: observed }, triggeredFlowSignals: [{ symbol: 'FIXT', date: '2026-10-29',
    severity: 'risk', type: 'retail', metric: '987654', reason: 'unsupported', institutionalNetVolume: 987654, retailNetVolume: -987654 }] });
assert.doesNotMatch(JSON.stringify(dataset), /987654|"noii"|institutionalNetVolume|retailNetVolume/);
const packet = buildAlcoIntelligencePacket({ title: 'Fixture', pulse, quotes: { FIXT: quote }, watchlist: ['FIXT'],
  flowSnapshots: { FIXT: old }, orderFlowSnapshots: { FIXT: observed } });
assert.doesNotMatch(JSON.stringify(packet), /987654|"noii"|institutionalNetVolume|retailNetVolume/);

await persistAlcoAssetPacket(data).catch(() => undefined);
const sent = posted.map(item => item.body).join('\n');
assert.ok(posted.length > 0);
assert.ok(sent.includes('level2-depth'), 'observed depth remains retained');
assert.doesNotMatch(sent, /987654|"noii"|institutionalNetVolume|retailNetVolume/);
console.log('Market activity: measured bars and FINRA volumes, no inferred participants/auction, observed depth retained.');
