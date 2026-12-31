import assert from 'node:assert/strict';
import fs from 'node:fs';
import { formatQuoteMove, getQuoteDisplayStatus, QUOTE_MOVE_TONE_CLASS } from '../src/features/stock-desk/ui/lib/quoteStatus';

const missing = formatQuoteMove(undefined);
assert.equal(missing.label, '—');
assert.equal(missing.tone, 'neutral');
assert.equal(missing.value, null);

const nanMove = formatQuoteMove(Number.NaN);
assert.equal(nanMove.label, '—');
assert.equal(nanMove.tone, 'neutral');

const up = formatQuoteMove(1.234);
assert.equal(up.label, '+1.23%');
assert.equal(up.tone, 'up');
assert.equal(up.value, 1.234);

const down = formatQuoteMove(-2.5);
assert.equal(down.label, '-2.50%');
assert.equal(down.tone, 'down');

const flat = formatQuoteMove(0);
assert.equal(flat.label, '0.00%');
assert.equal(flat.tone, 'neutral');

const screenerStyle = formatQuoteMove(1.26, { signed: true, digits: 1 });
assert.equal(screenerStyle.label, '+1.3%');

assert.equal(QUOTE_MOVE_TONE_CLASS.up, 'text-emerald-300');
assert.equal(QUOTE_MOVE_TONE_CLASS.down, 'text-rose-300');
assert.equal(QUOTE_MOVE_TONE_CLASS.neutral, 'text-slate-400');

const widget = fs.readFileSync('src/features/stock-desk/ui/components/LiquidMarketWidgets.tsx', 'utf8');
assert.match(widget, /formatQuoteMove\(quote\?\.dp\)/);
assert.doesNotMatch(widget, /quote\?\.dp \?\? 0/);

const dashboard = fs.readFileSync('src/features/stock-desk/ui/components/Dashboard.tsx', 'utf8');
assert.match(dashboard, /formatQuoteMove\(quote\?\.dp\)/);
assert.doesNotMatch(dashboard, /quote\?\.dp \?\? 0/);

// The Terminal's parts (20 Dec 2026): the price and the move come from one owner, and a missing move stays missing.
for (const [file, shown] of [['terminal/TerminalTools.tsx', /formatQuoteMove\(quote\?\.dp\)/], ['terminal/InstrumentHead.tsx', /formatQuoteMove\(quote\.dp\)/], ['terminal/TickerStrip.tsx', /shownPrice\(symbol, quotes\[symbol\]/], ['TerminalView.tsx', /changePercent: quotes\[symbol\]\?\.dp \?\? null/]] as const) {
  const part = fs.readFileSync('src/features/stock-desk/ui/components/' + file, 'utf8');
  assert.match(part, shown, file);
  assert.doesNotMatch(part, /\.dp (\?\?|\|\|) 0/, file);
}

const screener = fs.readFileSync('src/features/stock-desk/ui/components/ScreenerView.tsx', 'utf8');
// Screens are evaluated on provider screen fields; the displayed move is the real-time quote's (owner, 24 Nov 2026).
// The table is a component of its own since 20 Dec 2026; the view still hands it only the real-time quotes.
const screenTable = fs.readFileSync('src/features/stock-desk/ui/components/ScreenTable.tsx', 'utf8');
assert.match(screenTable, /formatQuoteMove\(live\?\.dp/);
assert.doesNotMatch(screenTable, /row\.quote\.(?:dp|c)\b/);
assert.match(screener, /useQuoteMap\(firstSymbols/);
assert.match(screener, /<ScreenTable [^>]*quotes=\{quotes\}/);
assert.doesNotMatch(screener, /const positive = \(result\.quote\.dp \|\| 0\) >= 0/);

const commandCenter = fs.readFileSync('src/features/command-center/ui/CommandCenter.tsx', 'utf8');
assert.doesNotMatch(commandCenter, /getAlcoQuotes|alcoQuotes|TacticalSparkline/, 'retired Tactical View must not keep a duplicate market owner in Command Center');

// A quote that has not arrived yet is pending, not unavailable (owner profile, 23 Nov: every card read
// "Unavailable · No quote source" for the 15 s the sources took to answer).
assert.equal(getQuoteDisplayStatus(undefined, Date.now(), { pending: true }).label, 'Loading');
assert.equal(getQuoteDisplayStatus(undefined, Date.now(), { pending: true }).provider, 'Asking quote sources');
assert.equal(getQuoteDisplayStatus(undefined).label, 'Unavailable', 'after every source answered without a quote');
assert.equal(getQuoteDisplayStatus(undefined, Date.now(), { pending: false }).provider, 'No quote source');
const overviewSource = fs.readFileSync('src/features/stock-desk/ui/components/Dashboard.tsx', 'utf8');
assert.match(overviewSource, /pending=\{quotesLoading\}/, 'overview cards pass the first-load state');

console.log('ALCO quote display semantics tests passed');
