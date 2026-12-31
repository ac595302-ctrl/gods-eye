import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<body><div id="mount"></div></body>', { url: 'http://localhost/', pretendToBeVisual: true });
const { window } = dom;
for (const [key, value] of Object.entries({  window, document: window.document, localStorage: window.localStorage,
  HTMLElement: window.HTMLElement, CustomEvent: window.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true})) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { createElement: h, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { WidgetInViewContext } = await import('../src/platform/widgets/inView');
const { default: Watchlist } = await import('../src/features/stock-desk/widgets/WatchlistWidget');
const { default: Today } = await import('../src/features/command-center/widgets/TodayWidget');
const { WATCHLIST_CHANGED } = await import('../src/features/stock-desk/widgets/watchlist');
const mounted = window.document.getElementById('mount')!;
const root = createRoot(mounted);
const seen: string[] = [];
let release!: (value: Response) => void;
const delayed = new Promise<Response>(done => release = done);
const at = Date.now();
const today = new Date(at);
const isoDate = [today.getFullYear(), today.getMonth() + 1, today.getDate()].map(value => String(value).padStart(2, '0')).join('-');
globalThis.fetch = async input => {
  const url = String(input);
  seen.push(url);
  if (url.endsWith('symbols=AAA')) return delayed;
  if (url.startsWith('/api/quotes?')) return Response.json({
    BBB: { symbol: 'BBB', c: 0.00000123, sourceQuality: 'live', currency: 'USD', session: 'continuous', marketTimestamp: at - 500000, receivedAt: at },
    CCC: { symbol: 'CCC', c: 12, sourceQuality: 'live', currency: 'USD', session: 'continuous', marketTimestamp: at - 10, receivedAt: at, dp: 0 },
    OTHER: { symbol: 'OTHER', c: 32, dp: 88 },
  });
  if (url.startsWith('/api/calendar/earnings/watched')) return Response.json({    unavailable: ['AAC'], rows: [
      { symbol: 'CCC', name: 'Test Company', isoDate, source: 'Yahoo Finance company calendar', epsForecast: 0.0045, estimated: true },
    ]  });
  if (url === '/api/calendar/earnings') return Response.json([], { headers: { 'X-GodsEye-Calendar-Status': 'refreshing' } });
  if (url === '/api/calendar/earnings?wait=1') return Response.json([], { headers: { 'X-GodsEye-Calendar-Status': 'cached-on-outage' } });
  return Response.json({});
};
const store = (symbols: string[]) => window.localStorage.setItem('alco_watchlist', JSON.stringify(symbols));
const paint = async (visible: boolean) => act(async () => {
  root.render(h(WidgetInViewContext.Provider, { value: visible }, h(Watchlist, { variant: 'summary', onOpen: () => { } })));
});
try {
  store(['AAA']);
  await paint(false);
  assert.equal(seen.length, 0);
  await paint(true);
  assert.deepEqual(seen, ['/api/quotes?symbols=AAA']);
  await act(async () => { store(['BBB']); window.dispatchEvent(new window.Event(WATCHLIST_CHANGED)); });
  assert.match(mounted.textContent!, /BBB.*Stale.*0.00000123 USD.*—/);
  assert.doesNotMatch(mounted.textContent!, /OTHER|0.00%|Current quotes/);
  await act(async () => { release(Response.json({ AAA: { symbol: 'AAA', c: 12 } })); });
  assert.doesNotMatch(mounted.textContent!, /AAA/);
  await act(async () => { store(['CCC']); window.dispatchEvent(new window.StorageEvent('storage', { key: 'alco_watchlist' })); });
  assert.match(mounted.textContent!, /CCC.*Real-time.*0.00%/);
  assert.doesNotMatch(mounted.textContent!, /BBB/);
  await act(async () => { store([]); window.dispatchEvent(new window.Event(WATCHLIST_CHANGED)); });
  assert.equal(seen.length, 3, 'Empty selection never restores default symbols');
  store(['CCC', 'AAC']);
  await act(async () => { root.render(h(Today, { variant: 'summary', onOpen: () => { } })); });
  assert.match(mounted.textContent!, /Test Company reports earnings/);
  assert.match(mounted.textContent!, /0.0045 · currency unavailable/);
  assert.match(mounted.textContent!, /Previous schedules/);
  assert.match(mounted.textContent!, /could not be checked/);
  assert.equal(seen.filter(url => url.includes('wait=1')).length, 1);
  assert.ok(!seen.some(url => url.includes('refresh=1')));
  // A remembered-empty section can check for new content once. Its
  // recurring timer belongs to visible content in its own OS window.
  const {OwnerWindowContext}=await import('../src/platform/windows/ownerWindow');
  const timers=new Set<number>();
  let serial=0;
  const owner={setTimeout:()=>{timers.add(++serial);return serial;},clearTimeout:(id:number)=>timers.delete(id)} as unknown as Window;
  const renderStatus=(value:boolean|'check')=>act(async()=>{
    root.render(h(OwnerWindowContext.Provider,{value:owner},
      h(WidgetInViewContext.Provider,{value},h(Today,{variant:'summary',onOpen:()=>{}}))));
  });
  await renderStatus('check');
  assert.equal(timers.size,0);
  await renderStatus(true);
  assert.equal(timers.size,1);
  await renderStatus(false);
  assert.equal(timers.size,0);
  await renderStatus(true);
  assert.equal(timers.size,1);
  await renderStatus('check');
  assert.equal(timers.size,0);

} finally {
  await act(async () => { root.unmount(); });
  window.close();
}
console.log('Command Center follows the exact watchlist and displays partial calendar receipts');
