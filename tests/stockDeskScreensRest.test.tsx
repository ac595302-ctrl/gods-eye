import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
registerHooks({ load(url, context, next) { return url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context); } });

// The desk keeps what a screen tells it (its research context) and draws the screen again. A screen that makes a new
// empty list at each drawing then told the desk something new each time, and the two drew each other without end while
// the first answer was on its way (22 Dec 2026).
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator, localStorage: dom.window.localStorage, HTMLElement: dom.window.HTMLElement, HTMLInputElement: dom.window.HTMLInputElement, HTMLTextAreaElement: dom.window.HTMLTextAreaElement, Element: dom.window.Element, Node: dom.window.Node, MutationObserver: dom.window.MutationObserver, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window), cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } })) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
Object.defineProperty(dom.window, 'matchMedia', { value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
// Nothing answers: the longest wait a person can have.
globalThis.fetch = (() => new Promise(() => undefined)) as typeof fetch;
console.error = console.warn = () => {};

const React = (await import('react')).default, { act } = React;
const { createRoot } = await import('react-dom/client');
const { TerminalView } = await import('../src/features/stock-desk/ui/components/TerminalView');
const { ScreenerView } = await import('../src/features/stock-desk/ui/components/ScreenerView');
const { WatchlistView } = await import('../src/features/stock-desk/ui/components/WatchlistView');
const nothing = () => undefined, watchlist = ['AAPL', 'MSFT'];

for (const [name, draw] of Object.entries({
  Terminal: (onContext: (value: unknown) => void) => React.createElement(TerminalView, { onSelectAsset: nothing, onResearch: nothing, onContext }),
  Screener: (onContext: (value: unknown) => void) => React.createElement(ScreenerView, { onSelectAsset: nothing, onResearch: nothing, onContext } as any),
  Watchlist: (onContext: (value: unknown) => void) => React.createElement(WatchlistView, { watchlist, onToggleWatchlist: nothing, onSelectAsset: nothing, onSendToStrategies: nothing, onResearch: nothing, onContext }),
})) {
  let told = 0;
  // Stops a loop that has no end, so the test reports it instead of hanging.
  function Desk() { const [, keep] = React.useState<unknown>(null); const hear = React.useCallback((value: unknown) => { told += 1; if (told < 200) keep(value); }, []); return draw(hear); }
  const root = createRoot(dom.window.document.getElementById('root')!);
  await act(async () => root.render(React.createElement(Desk)));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)); });
  console.log(name, 'told the desk', told, 'times');
  assert.ok(told >= 1 && told <= 6, `${name} told the desk ${told} times while nothing changed.`);
  await act(async () => root.unmount());
}
console.log('stock desk screens rest: ok');
process.exit(0);
