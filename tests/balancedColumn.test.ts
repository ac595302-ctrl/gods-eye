import assert from 'node:assert/strict';
import React from 'react';
import { JSDOM } from 'jsdom';
import { balancedColumn, MOVE_GAIN, useBalancedCard } from '../src/features/stock-desk/ui/lib/balancedColumn';

// F-148: the asset page's peer card goes in whichever column ends higher, so neither column ends early.
// Fixture heights (7 Dec): price column 899 px without peers, company column 1,171 px, peers 547 px, gap 16 px.
assert.equal(balancedColumn(899, 1171, 547, 16, 'left'), 'left', 'with no analysis yet, peers stay under the chart');
// With a full analysis panel the price column is taller, so peers move beside it.
assert.equal(balancedColumn(1500, 1171, 547, 16, 'left'), 'right');
assert.equal(balancedColumn(1500, 1171, 547, 16, 'right'), 'right', 'a placed card stays');
// A small gain never moves the card.
assert.equal(balancedColumn(1000, 1000 - MOVE_GAIN / 2, 300, 16, 'left'), 'left');
assert.equal(balancedColumn(1000, 1000, 300, 16, 'right'), 'right');
console.log('Balanced column: the peer card goes where the columns end closest together, and only moves for a clear gain.');

// The hook keeps watching: content that arrives long after the page opened still moves the card (while out of view).
const dom = new JSDOM('<!doctype html><div id="root"></div>');
Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
let resized = () => {};
Object.assign(dom.window, { ResizeObserver: class { constructor(run: () => void) { resized = run; } observe() {} disconnect() { resized = () => {}; } } });
dom.window.getComputedStyle = (() => ({ gridTemplateColumns: '600px 300px', rowGap: '16px' })) as unknown as typeof dom.window.getComputedStyle;
const heights = { left: 900, right: 1400 };
// The card is far below the window, so it may move.
dom.window.HTMLElement.prototype.getBoundingClientRect = function () {
  const height = this.dataset.column === 'left' ? heights.left : this.dataset.column === 'right' ? heights.right : 300;
  return { height, top: 5000, bottom: 5000 + height } as DOMRect;
};
let host!: HTMLDivElement;
function Page() {
  const left = React.useRef<HTMLDivElement>(null), right = React.useRef<HTMLDivElement>(null);
  const card = useBalancedCard('AAPL', { left, right }, dom.window as unknown as Window, 5, 20);
  host = card.host;
  return React.createElement('div', null,
    React.createElement('div', { ref: left, 'data-column': 'left' }, React.createElement('div', { ref: card.slots.left })),
    React.createElement('div', { ref: right, 'data-column': 'right' }, React.createElement('div', { ref: card.slots.right })));
}
const { createRoot } = await import('react-dom/client');
const root = createRoot(dom.window.document.getElementById('root')!);
await React.act(async () => root.render(React.createElement(Page)));
const at = () => host.closest('[data-column]')?.getAttribute('data-column');
await new Promise((resolve) => setTimeout(resolve, 60));
assert.equal(at(), 'left');
heights.left = 2400; resized();
await new Promise((resolve) => setTimeout(resolve, 40));
assert.equal(at(), 'right', 'a late change after the first decision still balances the columns');
await React.act(async () => root.unmount());
console.log('Balanced column: late content still moves the card.');
