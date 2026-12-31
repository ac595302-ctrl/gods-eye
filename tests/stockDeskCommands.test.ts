import assert from 'node:assert/strict';
import { deskCommands, validSavedViews } from '../src/features/stock-desk/ui/lib/commandRegistry';
import { createLinkStore } from '../src/features/stock-desk/ui/lib/deskLinks';

// The ⌘K registry (24 Nov 2026): typed text → one destination or action. Expected results are written out here.
const first = (input: string, context = {}) => deskCommands(input, context)[0];
assert.deepEqual(first('NVDA fin').action, { kind: 'asset', symbol: 'NVDA', section: 'financials' }, 'a symbol and a function code');
assert.deepEqual(first('nvda filings').action, { kind: 'asset', symbol: 'NVDA', section: 'filings' }, 'lower-case symbols and words work');
assert.deepEqual(first('NVDA').action, { kind: 'asset', symbol: 'NVDA', section: 'overview' }, 'a symbol alone opens the asset');
assert.ok(deskCommands('NVDA').some((command) => command.action.kind === 'watch'), 'and offers adding it to the watchlist');
assert.deepEqual(first('macro').action, { kind: 'view', view: 'dashboard', detail: 'macro' }, 'a desk word ranks above the same text as a ticker');
assert.deepEqual(first('yield curve').action, { kind: 'view', view: 'dashboard', detail: 'macro' });
assert.equal(deskCommands('macro').filter((command) => command.id.startsWith('asset:MACRO')).length, 1, 'the same word as a ticker is one fallback row (native finding: eight MACRO rows)');
assert.deepEqual(first('news', { symbol: 'AAPL' }).action, { kind: 'asset', symbol: 'AAPL', section: 'news' }, 'a function alone means the symbol on screen');
assert.deepEqual(first('scr').action, { kind: 'view', view: 'screener' });
assert.deepEqual(first('ask why did margins fall', { symbol: 'NVDA' }).action, { kind: 'ask', symbol: 'NVDA', question: 'why did margins fall' }, 'ask drafts a question; it never runs by itself');
assert.equal(deskCommands('ask').length, 0, 'ask needs a question');
assert.deepEqual(first('link red').action, { kind: 'link', colour: 'red' });
assert.deepEqual(first('unlink').action, { kind: 'link', colour: null });
assert.deepEqual(first('LINK-USD').action, { kind: 'asset', symbol: 'LINK-USD', section: 'overview' }, 'a ticker that starts with link is a ticker');
assert.equal(deskCommands('link').filter((command) => command.action.kind === 'link').length, 7, 'six colours and unlink');
assert.deepEqual(first('save view Earnings prep').action, { kind: 'save-view', name: 'Earnings prep' });
const views = [{ id: 'v1', name: 'Earnings prep', view: 'asset' as const, symbol: 'NVDA', link: 'red' as const, section: 'financials' as const, savedAt: 1 }];
assert.deepEqual(first('earn', { views }).action, { kind: 'open-view', id: 'v1' }, 'a saved view by name');
assert.ok(deskCommands('', { symbol: 'MSFT' }).length > 4, 'an empty palette offers the symbol on screen and the desk sections');
assert.ok(deskCommands('').every((command) => command.label && command.code));
assert.ok(deskCommands('x'.repeat(40)).length <= 12);
// Saved views: exact shapes only.
assert.deepEqual(validSavedViews(views), views);
assert.equal(validSavedViews([{ ...views[0], view: 'nowhere' }]), null);
assert.equal(validSavedViews([{ ...views[0], symbol: 'not a symbol' }]), null);
assert.equal(validSavedViews([{ ...views[0], link: 'pink' }]), null);
assert.equal(validSavedViews(Array.from({ length: 51 }, (_, index) => ({ ...views[0], id: 'v' + index }))), null);

// Links: one symbol per colour; publishing the same symbol again is not a change (no echo between linked desks).
const memory = new Map<string, string>();
const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => { memory.set(key, value); } };
const links = createLinkStore(storage);
let changes = 0; links.subscribe(() => { changes++; });
assert.equal(links.publish('red', 'nvda'), true);
assert.equal(links.publish('red', 'NVDA'), false, 'no echo');
assert.equal(links.publish('blue', 'bad symbol'), false);
assert.deepEqual([links.get(), changes], [{ red: 'NVDA' }, 1]);
assert.deepEqual(createLinkStore(storage).get(), { red: 'NVDA' }, 'links resume after a restart');
memory.set('gods-eye:stock-desk:links:v1', JSON.stringify({ red: 'AMD', pink: 'X', blue: 'not valid' }));
links.reload();
assert.deepEqual([links.get(), changes], [{ red: 'AMD' }, 2], 'another window’s write is adopted; unknown colours and bad symbols are dropped');
console.log('Stock Desk commands: symbols, functions, desk sections, Ask drafts, links and saved views resolve from one registry; links never echo.');
