import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
registerHooks({load(url,context,next){return url.endsWith('.css')?{format:'module',source:'',shortCircuit:true}:next(url,context);}});

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator, localStorage: dom.window.localStorage, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
// The exchange's quote when its summary request failed: no high, low, open or volume.
const bare = { symbol: 'AAPL', c: 100, d: 1, dp: 1, pc: 99, sourceQuality: 'live', receivedAt: Date.now() };
let quoteDown = false, quoteReads = 0, missing = true, refused = false;
const batches: string[][] = [];
globalThis.fetch = (async (input: any) => {
  const url = new URL(String(input), 'http://localhost/');
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  if (refused && url.pathname.startsWith('/api/alco/market/quote')) return json({ error: 'throttled' }, 429);
  if (url.pathname === '/api/alco/market/quote') { quoteReads++; return quoteDown ? json({ error: 'down' }, 404) : json(bare); }
  if (url.pathname === '/api/alco/market/quotes') {
    const asked = url.searchParams.get('symbols')!.split(',');
    batches.push(asked);
    return json(Object.fromEntries(asked.filter(symbol => !missing || symbol !== 'IWM')
      .map(symbol => [symbol, { ...bare, symbol: symbol === 'BAD' ? 'OTHER' : symbol, c: symbol === 'IWM' ? 55 : 100 }])));
  }
  if (url.pathname === '/api/profile') return json({ name: 'Apple', currency: 'USD', instrumentType: 'EQUITY' });
  return json({ error: 'not in this test' }, 500);
}) as typeof fetch;
console.error = console.warn = () => {};

const React = (await import('react')).default;
const { act } = React;
const { createRoot } = await import('react-dom/client');
const { AssetView } = await import('../src/features/stock-desk/ui/components/AssetView');
const { ScreenShownContext } = await import('../src/platform/sessions/screenShown');
const { useQuoteMap } = await import('../src/features/stock-desk/ui/components/LiquidMarketWidgets');
const { buildAlcoAssetPacket } = await import('../src/features/stock-desk/ui/lib/marketIntelligence');
const { keepPageScrolling, localTime, timelineStart } = await import('../src/features/stock-desk/ui/lib/chartState');

const container = dom.window.document.getElementById('root')!;
const wait = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
const until = async (done: () => boolean, ms = 8_000) => { const end = Date.now() + ms; while (!done() && Date.now() < end) await wait(50); assert.ok(done(), container.textContent!.slice(0, 400)); };
const button = (name: string) => [...container.querySelectorAll('button')].find((item) => item.textContent === name);

// A quote without a day range renders, and says "--" for it.
let root = createRoot(container);
await act(async () => root.render(React.createElement(AssetView, { symbol: 'AAPL' })));
await until(() => container.textContent!.includes('What Intel Search receives'));
assert.match(container.textContent!, /Range--/);
assert.match(buildAlcoAssetPacket({ symbol: 'AAPL', quote: bare as any, profile: { name: 'Apple', currency: 'USD' } as any }), /O\/H\/L\/PC --\/--\/--\/99\.00/);
await act(async () => root.unmount());

// A failed first quote is asked again by itself; if that fails too, the page offers Retry, which reads again.
quoteDown = true; quoteReads = 0;
root = createRoot(container);
await act(async () => root.render(React.createElement(AssetView, { symbol: 'AAPL' })));
await until(() => Boolean(button('Retry')));
assert.equal(quoteReads, 2);
quoteDown = false;
await act(async () => button('Retry')!.click());
await until(() => container.textContent!.includes('What Intel Search receives'));
assert.equal(quoteReads, 3);
await act(async () => root.unmount());

// A batch that left a symbol out is asked again in seconds, and new symbols read as loading meanwhile.
let seen!: ReturnType<typeof useQuoteMap>;
const loadingSeen: boolean[] = [];
function Map({ symbols }: { symbols: string[] }) { seen = useQuoteMap(symbols); loadingSeen.push(seen.loading); return null; }
root = createRoot(container);
await act(async () => root.render(React.createElement(Map, { symbols: ['SPY'] })));
await until(() => !seen.loading);
loadingSeen.length = 0;
await act(async () => root.render(React.createElement(Map, { symbols: ['SPY', 'IWM'] })));
assert.ok(loadingSeen.includes(true), 'a new set of symbols is pending, not unavailable');
await until(() => !seen.loading);
assert.equal(seen.quotes.IWM, undefined);
const first = seen.quotes.SPY;
assert.equal(first.symbol, 'SPY');
const sent = batches.length;
missing = false;
await until(() => Boolean(seen.quotes.IWM), 7_000);
assert.deepEqual(batches.slice(sent), [['IWM']], 'the early retry asks only for missing symbols');
assert.equal(seen.quotes.IWM?.c, 55);
assert.equal(seen.quotes.SPY, first, 'the successful quote and its receipt survive recovery unchanged');
await act(async () => root.unmount());

// The timing checks above use the actual timers. Hold the owner window's
// recovery callbacks here so we can deliver one just after its owner leaves.
const timers = new globalThis.Map<number, () => void>();
const owner: Window = window;
const set = owner.setTimeout.bind(owner), clear = owner.clearTimeout.bind(owner);
owner.setTimeout = (task: TimerHandler, delay?: number, ...args: unknown[]) => {
  if (typeof task === 'function' && (delay === 2000 || delay === 5000)) {
    timers.set(-delay, () => task(...args));
    return -delay;
  }
  return set(task, delay, ...args);
};
owner.clearTimeout = id => { if (id !== undefined && !timers.delete(id)) clear(id); };
quoteDown = true;
root = createRoot(container);
await act(async () => root.render(React.createElement(AssetView, { symbol: 'AAPL' })));
const delayedAsset = timers.get(-2000);
assert.ok(delayedAsset);
await act(async () => root.unmount());
assert.equal(timers.has(-2000), false);
const readsAtClose = quoteReads;
await act(async () => delayedAsset());
assert.equal(quoteReads, readsAtClose);

root = createRoot(container);
const renderMap = (symbols: string[], shown = true) => act(async () => root.render(
  React.createElement(ScreenShownContext.Provider, { value: shown }, React.createElement(Map, { symbols }))));
await renderMap(['QQQ', 'BAD', '^VIX']);
assert.equal(seen.quotes.BAD, undefined, 'a symbol mismatch is not evidence');
assert.equal(seen.quotes.QQQ.symbol, 'QQQ');
const retired = timers.get(-5000);
assert.ok(retired);
await renderMap(['GLD']);
assert.equal(timers.has(-5000), false);
const afterChange = batches.length;
await act(async () => retired());
assert.equal(batches.length, afterChange);
assert.deepEqual(Object.keys(seen.quotes), ['GLD']);
await renderMap(['DIA', 'BAD']);
assert.equal(timers.has(-5000), true);
await renderMap(['DIA', 'BAD'], false);
assert.equal(timers.has(-5000), false);
refused = true;
await renderMap(['IYR', 'XLV']);
assert.equal(timers.has(-5000), false, 'a rejected batch has no early retry');
await act(async () => root.render(React.createElement(AssetView, { symbol: 'AAPL' })));
assert.ok(button('Retry'));
assert.equal(timers.has(-2000), false, 'a throttled quote has no early retry');
await act(async () => root.unmount());
owner.setTimeout = set;
owner.clearTimeout = clear;

// A plain wheel is kept from the chart so the page scrolls; a pinch and sideways panning reach it.
const box = dom.window.document.createElement('div'), canvas = box.appendChild(dom.window.document.createElement('div'));
const reached: string[] = [], control = new dom.window.AbortController();
canvas.addEventListener('wheel', (event) => reached.push(`${event.deltaX},${event.deltaY},${event.ctrlKey}`));
keepPageScrolling(box, control.signal);
for (const init of [{ deltaY: 40 }, { deltaY: 4, ctrlKey: true }, { deltaX: 30, deltaY: 2 }]) {
  const event = new dom.window.WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
  canvas.dispatchEvent(event);
  assert.equal(event.defaultPrevented, false);
}
assert.deepEqual(reached, ['0,4,true', '30,2,false']);

// The 1D axis reads in local time, and the filing records are asked for within the route's 400 days.
assert.equal(localTime(1_800_000_000), new Date(1_800_000_000_000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }));
assert.equal(timelineStart(0, 1830 * 86_400), 1431 * 86_400);
assert.equal(timelineStart(1800 * 86_400, 1830 * 86_400), 1800 * 86_400);

// The indicators are not drawn again on a chart a range change has already removed.
assert.match(readFileSync('src/features/stock-desk/ui/components/ChartPane.tsx', 'utf8'), /!isRetired\(state\.chart\) \? drawIndicators/);

console.log('Stock Desk asset page: missing day range, quote retry, batch retry, chart wheel, local time and timeline range.');
process.exit(0);
