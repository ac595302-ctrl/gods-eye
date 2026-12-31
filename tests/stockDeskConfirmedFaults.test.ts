import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { act, createElement, useState } from 'react';
import { paperSessionOpen, placeOrder } from '../src/features/stock-desk/shared/paperLedger';

// Stock Desk faults confirmed in the desktop app (21 Dec 2026). SYNTHETIC values; no network.
// A paper order fills only when the regular session is confirmed open, or the market never closes.
assert.deepEqual(['regular', 'continuous', 'pre', 'post', 'closed', undefined].map(paperSessionOpen), [true, true, false, false, false, false]);
const refused = placeOrder({ startingCash: 100_000, createdAt: 0, trades: [] }, { symbol: 'MSFT', side: 'buy', quantity: 1000, fee: 0 }, { price: 458.76, live: true, at: 1, source: 'Fixture' }, 1, 'a');
assert.deepEqual(refused, { error: 'That costs $458,760.00; the account has $100,000.00 in cash (no margin).' });

// A panel inside a card that clips its rows must be able to leave it.
assert.match(readFileSync(new URL('../src/features/stock-desk/ui/deskLists.css', import.meta.url), 'utf8'),
  /\.desk-list :is\(\.desk-watch-list, \.desk-worth\):has\(\.desk-pop > \[aria-expanded="true"\]\) \{ overflow: visible; \}/);

// A strategy number can be emptied and begun with "-"; only readable numbers are passed on.
const dom = new JSDOM('<div id="root"></div>');
Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import('react-dom/client');
const { NumberField } = await import('../src/features/stock-desk/ui/components/PortfolioLabParts');
const passed: number[] = [];
function Held() { const [value, setValue] = useState(20); return createElement(NumberField, { value, onValue: (next: number) => { passed.push(next); setValue(next); } }); }
const root = createRoot(document.getElementById('root')!);
await act(async () => root.render(createElement(Held)));
const input = document.querySelector('input')!;
const type = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(input, text);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
});
await type('');
assert.deepEqual([input.value, input.hasAttribute('data-unread'), passed.length], ['', true, 0], 'an emptied field stays empty and passes nothing');
await type('-5');
assert.deepEqual([input.value, input.hasAttribute('data-unread'), passed], ['-5', false, [-5]]);
await act(async () => root.unmount());

// An added ticker is named as unknown only when the search answered and does not list it.
const { noListingFound } = await import('../src/features/stock-desk/ui/lib/api');
let answer: object = { result: [] };
globalThis.fetch = (async (url: string) => new Response(JSON.stringify(String(url).includes('BRK-B') ? { result: [{ symbol: 'BRK-B' }] } : answer))) as typeof fetch;
assert.equal(await noListingFound('ZZZQX'), true);
assert.equal(await noListingFound('BRK.B'), false, 'the search writes a share class with a hyphen');
answer = { result: [{ symbol: 'AAPL' }] };
assert.equal(await noListingFound('AAPL'), false);
answer = { result: [], degraded: true };
assert.equal(await noListingFound('ZZZQX'), false, 'a search that could not answer says nothing');
console.log('Stock Desk: paper orders wait for a confirmed session, cards let their panels out, number fields can be cleared, unknown tickers are named.');
process.exit(0);
