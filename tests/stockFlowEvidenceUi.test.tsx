import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
registerHooks({ load(url, context, next) { return url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context); } });
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const { buildMarketFlowSnapshot } = await import('../src/features/stock-desk/ui/lib/marketFlow');
const { buildOrderFlowMicrostructureSnapshot } = await import('../src/features/stock-desk/ui/lib/orderFlowMicrostructure');
const { OrderFlowMicrostructurePanel } = await import('../src/features/stock-desk/ui/components/OrderFlowMicrostructurePanel');
const { FlowBoard } = await import('../src/features/stock-desk/ui/components/terminal/TerminalTools');
const candles = [
  { timestamp: Date.parse('2026-10-28T00:00:00Z') / 1000, open: 98, high: 101, low: 97, close: 100, volume: 1000 },
  { timestamp: Date.parse('2026-10-29T00:00:00Z') / 1000, open: 100, high: 103, low: 99, close: 102, volume: 1500 },
];
const flow = buildMarketFlowSnapshot({ symbol: 'FIXT', candles });
const legacy = { ...flow, days: flow.days.map(day => ({ ...day, institutionalNetVolume: 987654, retailNetVolume: 987654, signal: 'institutional-accumulation' })) } as any;
legacy.latest = legacy.days.at(-1);
const empty = buildOrderFlowMicrostructureSnapshot({ symbol: 'FIXT', flow });
const panel = renderToStaticMarkup(React.createElement(OrderFlowMicrostructurePanel, { symbol: 'FIXT', snapshot: empty, flow: legacy }));
assert.match(panel, /Volume and order book/);
assert.match(panel, /1\.50×/);
assert.doesNotMatch(panel, /987654|institutional accumulation|large orders look like/i);
const board = renderToStaticMarkup(React.createElement(FlowBoard, { symbols: ['FIXT'], quotes: {}, flows: { FIXT: legacy }, focus: 'FIXT', loading: false, error: null, onFocus: () => {} }));
assert.match(board, /Volume vs prior sessions/);
assert.doesNotMatch(board, /987654|institutions buy|retail net/i);
const oneSided = { ...empty, level2: { symbol: 'FIXT', generatedAt: 1, sourceQuality: 'observed' as const, provider: 'Fixture depth',
  evidenceBasis: 'provider-depth/v1' as const, bestBid: 101, bestAsk: 0, midpoint: 101, spread: 0, spreadPct: 0,
  totalBidSize: 200, totalAskSize: 0, imbalancePct: 100, caveat: 'Fixture.', levels: [
    { level: 1, bidPrice: 101, bidSize: 200, bidValueUsd: 20200, bidPct: 100, askPrice: 0, askSize: 0, askValueUsd: 0, askPct: 0 },
  ] } };
const partial = renderToStaticMarkup(React.createElement(OrderFlowMicrostructurePanel, { symbol: 'FIXT', snapshot: oneSided, flow }));
assert.match(partial, /Best bid or ask unavailable/);
assert.doesNotMatch(partial, /calculated spread 0\.000%/);
// The actual component reads a provider response and hands the same supported
// book to the asset's research path, with auction fields stripped.
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
  localStorage: dom.window.localStorage, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
globalThis.fetch = (async () => Response.json({ ...oneSided.level2, bestAsk: 102,
  levels: [{ ...oneSided.level2.levels[0], askPrice: 102, askSize: 100, askValueUsd: 10200 }],
  noii: { pairedShares: 987654 } })) as typeof fetch;
const { createRoot } = await import('react-dom/client');
let handed: any = null;
const root = createRoot(dom.window.document.getElementById('root')!);
await React.act(async () => { root.render(React.createElement(OrderFlowMicrostructurePanel,
  { symbol: 'FIXT', snapshot: empty, flow, onDepthChange: value => { if (value) handed = value; } })); });
assert.equal(handed?.bestBid, 101);
assert.equal(handed?.bestAsk, 102);
assert.equal(handed?.evidenceBasis, 'provider-depth/v1');
assert.equal('noii' in handed, false);
await React.act(async () => root.unmount());
dom.window.close();
console.log('Market activity views show measured volume and keep incomplete depth visibly incomplete.');
